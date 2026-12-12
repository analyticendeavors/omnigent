// Round 4 part W: every counter reads the server's one waiting list.
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import {
  AE_WAITING_LIST_POLL_MS,
  aeOnYouCount,
  aeOpenCardCounts,
  aeResetWaitingTag,
  fetchAeWaiting,
} from "@/lib/aeWaitingCards";
import { aeTrackWaitLine, aeWaitWord, type AeProgressPlan } from "@/lib/aeProgress";
import { aeAnswerItem, aeComposerAnswer } from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";

const fetched = vi.mocked(authenticatedFetch);

const body = {
  items: [{ id: "card_a", kind: "decide", session_id: "s1" }],
  queued: [{ id: "card_b", kind: "vote", session_id: "s1", state: "queued", queue_id: "q1" }],
  counts: { decide: 1 },
  counts_by_session: { s1: 1 },
  counts_by_family: { s1: 1 },
  total: 1,
  degraded: [],
};

afterEach(() => {
  fetched.mockReset();
  aeResetWaitingTag();
});

describe("W1: counters read the list's counts", () => {
  it("a chat's count is counts_by_session, whatever the items' kinds", () => {
    const list = {
      counts_by_session: { s1: 2, s2: 1 },
      items: [
        { id: "stuck:s1", kind: "stuck", session_id: "s1" },
        { id: "step:s1:a", kind: "task", session_id: "s1" },
      ],
    } as unknown as AeWaitingList;
    expect(aeOpenCardCounts(list).get("s1")).toBe(2);
    expect(aeOnYouCount(list, "s1")).toBe(2);
    expect(aeOnYouCount(list, "s1", new Set(["s2"]))).toBe(3);
  });
});

describe("W3: the list is polled with If-None-Match", () => {
  it("polls every 5 seconds", () => {
    expect(AE_WAITING_LIST_POLL_MS).toBe(5_000);
  });

  it("reads queued and the per-chat counts, sends the tag back and keeps the body on a 304", async () => {
    fetched.mockResolvedValueOnce(Response.json(body, { headers: { ETag: '"t1"' } }));
    const first = await fetchAeWaiting();
    expect(first.queued.map((i) => i.id)).toEqual(["card_b"]);
    expect(first.counts_by_session).toEqual({ s1: 1 });
    fetched.mockResolvedValueOnce(new Response(null, { status: 304 }));
    const second = await fetchAeWaiting();
    const sent = fetched.mock.calls[1][1] as RequestInit;
    expect((sent.headers as Record<string, string>)["If-None-Match"]).toBe('"t1"');
    expect(second).toBe(first);
  });
});

describe("W6: the track line names counts and what it waits on (vote 3A)", () => {
  const plan = (over: Partial<AeProgressPlan>): AeProgressPlan => ({
    left: 8,
    onYou: 1,
    waiting: 0,
    machineFinishAt: null,
    machineUnknown: 3,
    onYouAfter: 1,
    finishBasis: "lower_bound",
    behindYou: 3,
    overdue: 1,
    idle: 0,
    ...over,
  });

  it("says 1 overdue · after your vote", () => {
    expect(aeTrackWaitLine(plan({}), aeWaitWord("vote"))).toBe("1 overdue · after your vote");
    expect(aeTrackWaitLine(plan({ overdue: 0 }), aeWaitWord("merge"))).toBe("after your merge");
    expect(aeTrackWaitLine(plan({ overdue: 2, behindYou: 0 }), "vote")).toBe("2 overdue");
  });

  it("says nothing of its own when the finish is measured", () => {
    expect(aeTrackWaitLine(plan({ finishBasis: "measured" }), "vote")).toBeNull();
  });
});

// Review round 1, G1: an answer over the route's limit, or a step's pasted results, goes as the
// chat's line, which the server's queue cannot hold. Until that line sends, every surface shows
// the item as answered: not open, not counted, not answerable a second time.
describe("G1: a line the server cannot hold keeps its item answered", () => {
  const card = {
    id: "card_a",
    kind: "decide",
    text: "Which picture budget?",
    choices: ["$10", "$20"],
    pictures: [],
    session_id: "s1",
    session_title: "Drizzle",
    asked_at: 0,
    url: "/c/s1",
  } as AeWaitingItem;
  const step = { ...card, id: "step:s1:s4", kind: "task", text: "Paste the smoke results" };
  const serve = (items: AeWaitingItem[]) =>
    fetched.mockImplementation(async (path) =>
      String(path).startsWith("/v1/ae/cards/waiting")
        ? Response.json({
            items,
            queued: [],
            counts: { decide: items.length },
            counts_by_session: { s1: items.length },
            counts_by_family: { s1: items.length },
            total: items.length,
            degraded: [],
          })
        : // The chat is busy: no send gets through.
          new Promise<Response>(() => {}),
    );
  afterEach(() => useChatStore.setState({ queuedMessages: [] }));

  it("a 3000-character answer on a busy chat leaves the card not answerable and not counted", async () => {
    serve([card]);
    aeAnswerItem(card, "x".repeat(3000));
    expect(useChatStore.getState().queuedMessages).toHaveLength(1);
    const list = await fetchAeWaiting();
    expect(list.items.map((one) => one.id)).not.toContain("card_a");
    expect(list.queued.map((one) => one.id)).toContain("card_a");
    expect(aeOnYouCount(list, "s1")).toBe(0);
    expect(aeOpenCardCounts(list).get("s1")).toBeUndefined();
    expect(aeComposerAnswer("$10", list.items, "s1")).toBeNull();
  });

  it("holds a step whose results go as the line the same way", async () => {
    serve([step]);
    aeAnswerItem(step, "All 12 smoke checks passed; log attached.");
    const list = await fetchAeWaiting();
    expect(list.items).toHaveLength(0);
    expect(list.queued.map((one) => one.id)).toEqual(["step:s1:s4"]);
    expect(aeOnYouCount(list, "s1")).toBe(0);
  });

  it("opens the card again once the line is removed from the chat's queue", async () => {
    serve([card]);
    aeAnswerItem(card, "x".repeat(3000));
    const [line] = useChatStore.getState().queuedMessages;
    useChatStore.getState().dequeueMessage(line.queueId);
    const list = await fetchAeWaiting();
    expect(list.items.map((one) => one.id)).toEqual(["card_a"]);
    expect(aeOnYouCount(list, "s1")).toBe(1);
  });
});
