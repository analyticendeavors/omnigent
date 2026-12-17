// Round 4 part W: every counter reads the server's one waiting list.
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import {
  AE_WAITING_LIST_POLL_MS,
  aeOnYouCount,
  aeOnYouParts,
  aeOpenCardCounts,
  aeResetWaitingTag,
  fetchAeWaiting,
} from "@/lib/aeWaitingCards";
import { aeTrackWaitLine, aeWaitWord, type AeProgressPlan } from "@/lib/aeProgress";
import { aeAnswerItem, aeComposerAnswer } from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";
import { getSessionState } from "@/hooks/useSessionState";
import { aePromptsOf } from "@/lib/aeOpenCounts";
import { aeBindWaitingClient, aeMoveToQueued, aeQueueAct, aeUndoQueued } from "@/lib/aeServerQueue";
import { AE_PROGRESS_QUERY_ROOT, AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { QueryClient } from "@tanstack/react-query";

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
    expect(aeTrackWaitLine(plan({}), aeWaitWord("secret"))).toBe("1 overdue · after your key");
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

// Review round 1, G2 and C4: a chat paused on one tool approval showed "1 on you" and "1 paused" on
// the track and nothing on its sidebar row. The server counts the pop-up once in counts_by_session;
// every surface now splits that one number into pop-ups and the rest, read from the list.
describe("G2: one tool-approval pop-up is one wait everywhere", () => {
  const list = {
    items: [{ id: "prompt:el_1", kind: "prompt", session_id: "s1" }],
    counts_by_session: { s1: 1 },
  } as unknown as AeWaitingList;

  it("the sidebar row reads it from the list, paused, even when the session row says 0", () => {
    const counts = aeOpenCardCounts(list);
    const state = getSessionState(
      { status: "running", pending_elicitations_count: 0 },
      null,
      counts.get("s1"),
      aePromptsOf(counts, "s1"),
    );
    expect(state).toMatchObject({ kind: "awaiting", count: 1 });
    expect(state && "cards" in state ? state.cards : undefined).toBeUndefined();
  });

  it("the track shows it as 1 paused and no on-you pill: the same one wait", () => {
    expect(aeOnYouParts(list, "s1", undefined, 0, 1)).toEqual({ paused: 1, onYou: 0 });
    expect(aeOnYouCount(list, "s1")).toBe(1);
  });

  it("before the list is read, the session's own pop-up count stands in", () => {
    const counts = aeOpenCardCounts({});
    expect(aePromptsOf(new Map(), "s1")).toBeUndefined();
    expect(aePromptsOf(counts, "s1")).toBe(0);
    expect(aeOnYouParts(undefined, "s1", undefined, 2, 1)).toEqual({ paused: 1, onYou: 2 });
  });
});

// Review round 1, nits G4 and G5.
describe("G4 and G5: one post per act, and every count moves with it", () => {
  const list = (): AeWaitingList => ({
    items: [
      { id: "card_a", kind: "decide", session_id: "s1", family_root: "lead" } as AeWaitingItem,
    ],
    queued: [],
    counts: { decide: 1 },
    counts_by_session: { s1: 1 },
    counts_by_family: { lead: 1 },
    total: 1,
    degraded: [],
  });
  afterEach(() => aeBindWaitingClient(null as unknown as QueryClient));

  it("G4: a double click on an answer posts it once", async () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, list());
    aeBindWaitingClient(qc);
    const answers: ((r: Response) => void)[] = [];
    const answer = (r: Response) => answers.forEach((done) => done(r.clone()));
    fetched.mockImplementation((path) =>
      String(path).endsWith("/answer")
        ? new Promise<Response>((done) => {
            answers.push(done);
          })
        : Promise.resolve(Response.json(list())),
    );
    const item = list().items[0]!;
    const first = aeQueueAct(item, { kind: "answer", answer: "$10" }, "line");
    const second = aeQueueAct(item, { kind: "answer", answer: "$10" }, "line");
    answer(Response.json({ ok: true, queue_id: "q1" }));
    await Promise.all([first, second]);
    expect(fetched.mock.calls.filter(([path]) => String(path).endsWith("/answer"))).toHaveLength(1);
  });

  it("an answer and its Undo read the timeline again, so its on-you count follows", async () => {
    const qc = new QueryClient();
    const stale = () => qc.getQueryState([AE_PROGRESS_QUERY_ROOT, "s1"])!.isInvalidated;
    qc.setQueryData(AE_WAITING_QUERY_KEY, list());
    qc.setQueryData([AE_PROGRESS_QUERY_ROOT, "s1"], { counts: { on_you: 1 } });
    aeBindWaitingClient(qc);
    fetched.mockImplementation(() => Promise.resolve(Response.json({ ok: true, queue_id: "q1" })));
    await aeQueueAct(list().items[0]!, { kind: "answer", answer: "$10" }, "line");
    expect(stale()).toBe(true);
    qc.setQueryData([AE_PROGRESS_QUERY_ROOT, "s1"], { counts: { on_you: 0 } });
    expect(stale()).toBe(false);
    await aeUndoQueued("q1");
    expect(stale()).toBe(true);
  });

  const acting = (refusal: () => Response) => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, list());
    aeBindWaitingClient(qc);
    fetched.mockImplementation(() => Promise.resolve(refusal()));
    return () => qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
  };
  const conflict = (error: object) => () => Response.json({ error }, { status: 409 });

  it("an answer to a card already closed takes the card off the list", async () => {
    const held = acting(conflict({ message: "already closed", settled: true }));
    const sent = aeQueueAct(list().items[0]!, { kind: "answer", answer: "$10" }, "line");
    await expect(sent).rejects.toMatchObject({ settled: true, message: "already closed" });
    expect([held().items, held().queued, held().total]).toEqual([[], [], 0]);
    expect(held().counts_by_session).toEqual({ s1: 0 });
  });

  it("any other refusal opens the card again, with the server's own words", async () => {
    const held = acting(conflict({ message: "this chat is archived" }));
    const sent = aeQueueAct(list().items[0]!, { kind: "answer", answer: "$10" }, "line");
    await expect(sent).rejects.toThrow("this chat is archived");
    expect([held().items.map((one) => one.id), held().total]).toEqual([["card_a"], 1]);
  });

  it("an Undo opens the card at once, and a second press posts nothing", async () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, aeMoveToQueued(list(), "card_a", "line", "answer", "q9"));
    aeBindWaitingClient(qc);
    fetched.mockClear();
    fetched.mockImplementation(() => Promise.resolve(Response.json({ ok: true })));
    await Promise.all([aeUndoQueued("q9"), aeUndoQueued("q9")]);
    expect(fetched.mock.calls.filter(([path]) => String(path).endsWith("/undo"))).toHaveLength(1);
    const held = qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect([held.queued, held.total, held.counts_by_session]).toEqual([[], 1, { s1: 1 }]);
    expect(held.items[0]).toMatchObject({ id: "card_a", state: "open" });
    expect(held.items[0]).not.toHaveProperty("queue_id");
  });

  it.each([
    ["succeeds", () => Response.json({ ok: true, queue_id: "q7" })],
    ["fails", () => new Response("{}", { status: 500 })],
  ])("an Undo that beats the answer's reply holds when it %s late", async (_how, late) => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, list());
    aeBindWaitingClient(qc);
    const held = () => qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    const replies: ((r: Response) => void)[] = [];
    fetched.mockClear();
    fetched.mockImplementation((path) =>
      String(path).endsWith("/answer")
        ? new Promise<Response>((done) => {
            replies.push(done);
          })
        : Promise.resolve(Response.json({ ok: true })),
    );
    const card = list().items[0]!;
    const first = aeQueueAct(card, { kind: "answer", answer: "$10" }, "line");
    // A list read names the act before the post is answered, so Undo shows.
    qc.setQueryData(AE_WAITING_QUERY_KEY, aeMoveToQueued(held(), "card_a", "line", "answer", "q7"));
    await aeUndoQueued("q7");
    const second = aeQueueAct(card, { kind: "answer", answer: "$20" }, "line 2");
    expect(replies).toHaveLength(2);
    replies[0]!(late());
    await first;
    expect(held().queued.map((one) => [one.queued_line, one.queue_id])).toEqual([
      ["line 2", undefined],
    ]);
    replies[1]!(Response.json({ ok: true, queue_id: "q8" }));
    await second;
    expect(held().queued.map((one) => one.queue_id)).toEqual(["q8"]);
    expect([held().items, held().total, held().counts_by_session]).toEqual([[], 0, { s1: 0 }]);
  });

  it("an Undo of an act the server no longer holds clears it from the bar", async () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, aeMoveToQueued(list(), "card_a", "line", "answer", "q8"));
    aeBindWaitingClient(qc);
    fetched.mockImplementation(() =>
      Promise.resolve(Response.json({ error: { message: "no queued act" } }, { status: 404 })),
    );
    await expect(aeUndoQueued("q8")).rejects.toMatchObject({ status: 404 });
    const held = qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect([held.queued, held.items]).toEqual([[], []]);
  });

  it("G5: an item moved to queued leaves its family's count too", () => {
    const moved = aeMoveToQueued(list(), "card_a", "line", "answer");
    expect(moved.counts_by_session).toEqual({ s1: 0 });
    expect(moved.counts_by_family).toEqual({ lead: 0 });
  });
});
