import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import { aeAnsweredHidden, aeResetAnsweredHere } from "@/lib/aeAnsweredHere";
import { type AePrCard, aePrConflicts } from "@/lib/aePrs";
import { type AeWaitingItem, aeReplacedBy } from "@/lib/aeWaitingCards";
import {
  aeAnswerItem,
  aeChatSummary,
  aeComposerAnswer,
  aeConflictItemFor,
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
  aeResetAnsweredHere();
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

  it("answering hides the card here at once and queues the line with its marker", () => {
    aeAnswerItem(item(), "Build as drawn");
    expect(aeAnsweredHidden("card_a")).toBe(true);
    expect(queued()).toEqual([expect.stringMatching(/\[card card_a\]$/)]);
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
      ],
    };
    expect(aeChatSummary(group)).toEqual({
      line: "2 answers · 1 step · 1 pull request",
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
