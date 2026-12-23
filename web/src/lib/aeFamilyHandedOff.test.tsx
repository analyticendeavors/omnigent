import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: vi.fn(),
}));

import type { Conversation } from "@/hooks/useConversations";
import {
  aeHandedOffItems,
  aeHandedOffLabel,
  aeHandedOffQueued,
  aeHandedOffTrackLabel,
  aeOpenedChatsOf,
  useAeOpenedChatIds,
} from "@/lib/aeFamilyHandedOff";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { authenticatedFetch } from "@/lib/identity";

const fetched = vi.mocked(authenticatedFetch);
const BY_ME = { "ae.opened_by": "me" };
const row = (id: string, labels: Record<string, string> = {}, over: Partial<Conversation> = {}) =>
  ({ id, labels, updated_at: 1, ...over }) as Conversation;
const item = (id: string, kind: string, session_id: string, asked_at = 1) =>
  ({ id, kind, session_id, asked_at, choices: [], text: id }) as unknown as AeWaitingItem;

describe("aeOpenedChatsOf", () => {
  const opened = (rows: Conversation[]) => aeOpenedChatsOf(rows, "me").map((one) => one.id);

  it("names the open handoff chats this chat opened, and no other chat", () => {
    expect(
      opened([
        row("me", BY_ME),
        row("handoff", BY_ME),
        row("elsewhere", { "ae.opened_by": "other" }),
        row("plain"),
        row("archived", BY_ME, { archived: true }),
        row("helper", { ...BY_ME, "ae.orch": "me" }),
        row("fork", { ...BY_ME, "omnigent.fork.source_id": "me" }),
      ]),
    ).toEqual(["handoff"]);
  });

  it("leaves out another owner's chat, and everything once this chat is archived", () => {
    const theirs = row("handoff", BY_ME, { owner: "b" });
    expect(opened([row("me", {}, { owner: "a" }), theirs])).toEqual([]);
    expect(opened([row("me", {}, { archived: true }), row("handoff", BY_ME)])).toEqual([]);
  });

  it("works when no list holds this chat's own row", () => {
    expect(opened([row("handoff", BY_ME)])).toEqual(["handoff"]);
  });
});

describe("aeHandedOffItems", () => {
  const opened = new Set(["handoff"]);

  it("takes question cards, newest first, and pop-ups; nothing else a chat can wait on", () => {
    const out = ["merge", "conflict", "stopped", "step", "stuck", "secret", "rabbit", "start"];
    const handed = aeHandedOffItems(
      [
        ...["decide", "vote", "run", "task", "look"].map((kind, index) =>
          item(`card_${kind}`, kind, "handoff", index + 1),
        ),
        ...out.map((kind) => item(`${kind}:handoff`, kind, "handoff")),
        item("prompt:el_1", "prompt", "handoff"),
      ],
      "me",
      opened,
    );
    expect(handed.cards.map((one) => one.kind)).toEqual(["look", "task", "run", "vote", "decide"]);
    expect(handed.prompts.map((one) => one.id)).toEqual(["prompt:el_1"]);
    expect(handed.count).toBe(6);
  });

  it("lists an answered card and counts it nowhere", () => {
    const card = { ...item("card_a", "decide", "handoff"), answered_pending: true };
    const handed = aeHandedOffItems([card], "me", opened);
    expect(handed.cards).toHaveLength(1);
    expect(handed.count).toBe(0);
    expect(aeHandedOffLabel(0)).toBe("Handed off");
  });

  it("leaves out this chat's own questions and those of a handoff chat's helper", () => {
    const items = [item("card_own", "decide", "me"), item("card_helper", "decide", "helper")];
    expect(aeHandedOffItems(items, "me", opened).count).toBe(0);
    expect(aeHandedOffItems(undefined, "me", opened).count).toBe(0);
  });
});

describe("aeHandedOffQueued", () => {
  it("takes answers to the band's cards, never a handoff chat's other queued acts", () => {
    const queued = (id: string, kind: string, chat: string, queued_act: string) => ({
      ...item(id, kind, chat),
      queued_act,
    });
    const acts = [
      queued("card_answered", "decide", "handoff", "answer"),
      queued("card_cleared", "decide", "handoff", "dismiss"),
      queued("step:handoff:s1", "step", "handoff", "done"),
      queued("step:handoff:s2", "step", "handoff", "answer"),
      queued("card_own", "decide", "me", "answer"),
    ];
    const taken = aeHandedOffQueued(acts, "me", new Set(["handoff"]));
    expect(taken.map((one) => one.id)).toEqual(["card_answered"]);
  });
});

describe("the band's words", () => {
  it("counts in the heading", () => {
    expect(aeHandedOffLabel(1)).toBe("Handed off · 1 question");
    expect(aeHandedOffLabel(3)).toBe("Handed off · 3 questions");
  });

  it("names the handed off questions first in the track's label", () => {
    const label = "Progress: 5 left. Open the timeline";
    expect(aeHandedOffTrackLabel(label, 0, false, false)).toBe(label);
    expect(aeHandedOffTrackLabel(label, 2, false, false)).toBe(`2 handed off. ${label}`);
    expect(aeHandedOffTrackLabel("unused", 1, true, false)).toBe(
      "1 handed off. Open the questions",
    );
    expect(aeHandedOffTrackLabel("unused", 1, true, true)).toBe(
      "1 handed off. Close the questions",
    );
  });
});

describe("useAeOpenedChatIds", () => {
  let reads: string[] = [];

  beforeEach(() => {
    reads = [];
    fetched.mockReset();
    fetched.mockImplementation(async (input) => {
      const one = /\/v1\/sessions\/([^/?]+)\?/.exec(String(input))?.[1];
      if (one) {
        reads.push(one);
        return Response.json({ id: one, labels: BY_ME, archived: one === "shut", items: [] });
      }
      const data = [row("me", {}, { owner: "a" }), row("handoff", BY_ME)];
      return Response.json({ data, has_more: false });
    });
  });
  afterEach(cleanup);

  function run(sessionId: string | null, items: AeWaitingItem[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
    const view = renderHook(({ waiting }) => useAeOpenedChatIds(sessionId, waiting), {
      wrapper,
      initialProps: { waiting: items },
    });
    return { ...view, client };
  }

  it("reads a waiting chat no list holds once, and leaves out one that is archived", async () => {
    const waiting = ["handoff", "older", "shut"].map((id) => item(`card_${id}`, "decide", id));
    const { result, rerender } = run("me", waiting);
    await waitFor(() => expect([...result.current]).toEqual(["handoff", "older"]));
    rerender({ waiting: [...waiting] });
    await waitFor(() => expect(reads.sort()).toEqual(["older", "shut"]));
  });

  it("takes a list's row over the older copy of a chat it read on its own", async () => {
    const waiting = ["older", "third"].map((id) => item(`card_${id}`, "decide", id));
    const { result, client } = run("me", waiting);
    await waitFor(() => expect([...result.current]).toEqual(["handoff", "older", "third"]));
    const list = (rows: Conversation[]) =>
      act(() => {
        client.setQueryData(["conversations", "later page"], { pages: [{ data: rows }] });
      });
    list([row("older", BY_ME, { archived: true })]);
    expect([...result.current]).toEqual(["handoff", "third"]);
    list([row("older", BY_ME, { owner: "b" }), row("third", BY_ME, { owner: "a" })]);
    expect([...result.current]).toEqual(["handoff", "third"]);
  });

  it("names none without a chat, as for the master chat", () => {
    const { result } = run(null, [item("card_1", "decide", "handoff")]);
    expect(result.current.size).toBe(0);
    expect(fetched).not.toHaveBeenCalled();
  });
});
