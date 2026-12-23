import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import { QueryClient } from "@tanstack/react-query";
import { aeBindWaitingClient } from "@/lib/aeServerQueue";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeActionNotSent, aeQueuedSent } from "@/lib/aeQueuedActions";
import { type AePrCard, aePrConflicts } from "@/lib/aePrs";
import { type AeWaitingItem, aeCountsBySession, aeReplacedBy } from "@/lib/aeWaitingCards";
import {
  aeAnswerItem,
  aeChatSummary,
  aeComposerAnswer,
  aeConflictItemFor,
  aeInboxItems,
  aeOwnRowsOnYou,
  aeFixConflicts,
  aeRestoreCard,
} from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";

function item(over: Partial<AeWaitingItem> = {}): AeWaitingItem {
  return {
    id: "card_a",
    kind: "look",
    text: "Build as drawn?",
    choices: ["Build as drawn", "Change it"],
    pictures: [],
    session_id: "s1",
    session_title: "Chat one",
    asked_at: 1_700_000_000,
    url: "/c/s1",
    ...over,
  };
}

function respond(status: number, body: unknown) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

const queued = () => useChatStore.getState().queuedMessages.map((m) => m.text);

beforeEach(() => {
  fetchMock.mockReset();
  useChatStore.setState({ queuedMessages: [] });
});

describe("composer text as a card's answer", () => {
  it("matches one choice of one open card in this chat, trimmed and case-insensitive", () => {
    const hit = aeComposerAnswer("  build AS drawn ", [item()], "s1");
    expect(hit?.item.id).toBe("card_a");
    expect(hit?.choice).toBe("Build as drawn");
  });

  it("does not answer when two cards share the label, or the card is another chat's or a step", () => {
    const two = [item(), item({ id: "card_b" })];
    expect(aeComposerAnswer("Build as drawn", two, "s1")).toBeNull();
    expect(aeComposerAnswer("Build as drawn", [item({ session_id: "s2" })], "s1")).toBeNull();
    expect(
      aeComposerAnswer("Done", [item({ id: "step:s1:x", choices: ["Done"] })], "s1"),
    ).toBeNull();
    expect(aeComposerAnswer("Build", [item()], "s1")).toBeNull();
    expect(aeComposerAnswer("Build as drawn", [item()], null)).toBeNull();
  });

  it("takes a pasted line that carries one open card's marker, notes and all", () => {
    const vote = item({ id: "card_v", kind: "vote", tag: "nav-r2", choices: [] });
    const pasted = "Two rows (2B). [vote nav-r2]\n\nKeep the icons small";
    expect(aeComposerAnswer(` ${pasted}\n`, [item(), vote], "s1")).toEqual({
      item: vote,
      choice: pasted,
    });
    expect(aeComposerAnswer("Yes. [card card_a]", [item(), vote], "s1")?.item.id).toBe("card_a");
    // Quoted, another chat's, two at once, or a line the cards wrote: it goes as typed.
    for (const text of [
      "> Two rows (2B). [vote nav-r2]",
      "Two rows. [vote other]",
      "A. [vote nav-r2]\nB. [card card_a]",
      'Answer to your question "Look?": yes [card card_a]',
      'Explain more about your question "Look?": the user asked. [card card_a]',
    ])
      expect(aeComposerAnswer(text, [item(), vote], "s1"), text).toBeNull();
    expect(aeComposerAnswer(pasted, [{ ...vote, session_id: "s2" }], "s1")).toBeNull();
  });

  it("answering records it on the server and shows the card as queued at once", () => {
    fetchMock.mockResolvedValue(respond(200, { queue_id: "q1" }));
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, {
      items: [item()],
      queued: [],
      counts: {},
      counts_by_session: { s1: 1 },
      total: 1,
      degraded: [],
    });
    aeBindWaitingClient(qc);
    aeAnswerItem(item(), "Build as drawn");
    const list = qc.getQueryData<{ items: unknown[]; queued: AeWaitingItem[] }>(
      AE_WAITING_QUERY_KEY,
    )!;
    expect(list.items).toEqual([]);
    expect(list.queued[0].queued_line).toMatch(/\[card card_a\]$/);
    expect(fetchMock.mock.calls[0][0]).toBe("/v1/ae/cards/card_a/answer");
    expect(queued()).toEqual([]);
  });
});

describe("round 3 review fixes", () => {
  it("does not answer a card whose answer the server already has", () => {
    expect(aeComposerAnswer("Build as drawn", [item({ answered_pending: true })], "s1")).toBeNull();
  });

  it("gives an answer too long for the answer route a line-only action, so a failed send shows the card again", async () => {
    const long = "x".repeat(2001);
    aeAnswerItem(item({ choices: [] }), long);
    const queuedLine = useChatStore.getState().queuedMessages[0];
    expect(queuedLine.aeAction).toEqual({
      kind: "answer",
      itemId: "card_a",
      sessionId: "s1",
      lineOnly: true,
    });
    aeActionNotSent(queuedLine.aeAction!);
    // Sent, it posts nothing: the line alone carries the answer.
    await aeQueuedSent(queuedLine.aeAction!, null);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts this chat's conflict rows on the track with or without a plan, and its plan steps only without", () => {
    const rows = [
      item({ id: "conflict:o/r#5", kind: "conflict", choices: [] }),
      item({ id: "step:s1:a", kind: "task", choices: [] }),
      item({ id: "step:s2:b", kind: "task", choices: [], session_id: "s2" }),
    ];
    const family = new Set(["s2"]);
    expect(aeOwnRowsOnYou(rows, "s1", family, { plan: true, master: false })).toBe(2);
    expect(aeOwnRowsOnYou(rows, "s1", family, { plan: false, master: false })).toBe(3);
    expect(aeOwnRowsOnYou(rows, "s1", family, { plan: false, master: true })).toBe(0);
  });

  it("leaves a conflict whose fix is sent out of Your move, off the track and out of the count", () => {
    const conflict = item({ id: "conflict:o/r#5", kind: "conflict", choices: [] });
    const sent = { ...conflict, fixing: true, fix_sent_at: 1, fix_sent_to: "s1" };
    const flags = { plan: false, master: false };
    expect(aeOwnRowsOnYou(aeInboxItems([conflict], null, "s1"), "s1", undefined, flags)).toBe(1);
    expect(aeInboxItems([sent], null, "s1")).toEqual([]);
    expect(aeOwnRowsOnYou(aeInboxItems([sent], null, "s1"), "s1", undefined, flags)).toBe(0);
    expect(aeCountsBySession({ items: [conflict] })).toEqual({ s1: 1 });
    expect(aeCountsBySession({ items: [sent] })).toEqual({});
  });
});

describe("a chat's line in the grouped inbox", () => {
  it("counts answers, steps, pull requests and stopped, with a red mark", () => {
    const group = {
      sessionId: "s1",
      title: "Chat one",
      stopped: false,
      current: false,
      items: [
        item(),
        item({ id: "card_b" }),
        item({ id: "step:s1:x" }),
        item({ id: "conflict:o/r#3", kind: "conflict" }),
        item({ id: "secret:r1", kind: "secret" }),
      ],
    };
    expect(aeChatSummary(group)).toEqual({
      line: "2 answers · 1 key · 1 step · 1 pull request",
      mark: "conflicts",
    });
    expect(
      aeChatSummary({
        ...group,
        stopped: true,
        items: [item({ kind: "stopped", id: "stopped:s1" })],
      }),
    ).toEqual({
      line: "1 stopped",
      mark: "stopped on you",
    });
  });
});

describe("fix conflicts and restore", () => {
  it("posts the fix and queues the server's line into the pull request's chat", async () => {
    fetchMock.mockResolvedValue(
      respond(200, { ok: true, message: "Merge main into your branch.", sent_at: 1 }),
    );
    await aeFixConflicts("s1", "https://github.com/o/r/pull/3");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/v1/ae/prs/fix-conflicts");
    expect(JSON.parse(init.body)).toEqual({
      session_id: "s1",
      pr: "https://github.com/o/r/pull/3",
    });
    expect(queued()).toEqual(["Merge main into your branch."]);
  });

  it("throws the server's own words on a refusal and queues nothing", async () => {
    fetchMock.mockResolvedValue(
      respond(429, { error: { code: "cooldown", message: "already asked at 14:20 UTC" } }),
    );
    await expect(aeFixConflicts("s1", "https://github.com/o/r/pull/3")).rejects.toThrow(
      "already asked at 14:20 UTC",
    );
    expect(queued()).toEqual([]);
  });

  it("restores a replaced card and tells the chat", async () => {
    fetchMock.mockResolvedValue(
      respond(200, { ok: true, message: "The user restored your question x [card c0]" }),
    );
    await aeRestoreCard("c0", "s1");
    expect(fetchMock.mock.calls[0]![0]).toBe("/v1/ae/cards/c0/restore");
    expect(queued()).toHaveLength(1);
  });

  it("finds a pull request's conflict item by its address", () => {
    const conflict = item({
      id: "conflict:k",
      kind: "conflict",
      url: "https://github.com/O/r/pull/3/",
    });
    expect(aeConflictItemFor([item(), conflict], "https://github.com/o/r/pull/3")).toBe(conflict);
    expect(aeConflictItemFor([item()], "https://github.com/o/r/pull/3")).toBeNull();
  });

  it("lists only the restorable cards a card replaced", () => {
    const row = {
      id: "c0",
      kind: "decide",
      text: "Old",
      session_id: "s1",
      session_title: null,
      replaced_by: "card_a",
      replaced_by_text: null,
      replaced_at: 100,
      undo_until: 700,
    };
    expect(aeReplacedBy([row], "card_a", 600)).toEqual([row]);
    expect(aeReplacedBy([row], "card_a", 701)).toEqual([]);
    expect(aeReplacedBy([row], "card_b", 600)).toEqual([]);
  });
});

describe("a conflicting pull request", () => {
  const card = (over: Partial<AePrCard>) =>
    ({ state: "open", mergeable: { state: "clean", detail: "" }, ...over }) as AePrCard;
  it("reads the server's flag or the conflicted state, drafts included, only while open", () => {
    expect(aePrConflicts(card({ conflict: true, draft: true }))).toBe(true);
    expect(aePrConflicts(card({ mergeable: { state: "conflicted", detail: "" } }))).toBe(true);
    expect(aePrConflicts(card({}))).toBe(false);
    expect(aePrConflicts(card({ state: "merged", conflict: true }))).toBe(false);
  });
});
