import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  type AeWaitingItem,
  aeChatQuestions,
  aeCountsBySession,
  aeMovesWithoutCard,
  aeOnYouCount,
  aeStepMessageUrl,
  aeNotifyText,
  aeOpenCardCounts,
  aeQuestionParts,
  aeWaitingCardFor,
  aeWaitingForStep,
  aeWaitingIsCard,
  aeWaitingOrder,
  aeWaitingPictureName,
} from "./aeWaitingCards";

const item = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "card_1",
  kind: "decide",
  text: "Ship it?",
  choices: [],
  pictures: [],
  session_id: "s1",
  session_title: "Drizzle List",
  asked_at: 100,
  url: "/c/s1?message=m1",
  ...over,
});

import { AE_PROGRESS_PLAN_SAMPLE } from "@/components/aeProgress/aeProgressSample";
import { aeProgressSteps, parseAeProgress } from "@/lib/aeProgress";
import { aeGettingReadyRows, aeInboxItems, aeKeptRows, aeMergingRows } from "@/lib/aeWaitingInbox";

const HEAD_A = "a".repeat(40);

beforeEach(() => fetchMock.mockReset());

describe("aeWaitingCards", () => {
  it("tells cards from steps, merges and stopped chats", () => {
    expect(aeWaitingIsCard(item({}))).toBe(true);
    expect(aeWaitingIsCard(item({ id: "step:s1:t1" }))).toBe(false);
    expect(aeWaitingIsCard(item({ id: "merge:o/r#1" }))).toBe(false);
    expect(aeWaitingIsCard(item({ id: "stopped:s1" }))).toBe(false);
  });

  it("puts cards first, decide then task then look, oldest first, the rest as served", () => {
    const order = aeWaitingOrder([
      item({ id: "look", kind: "look", asked_at: 1 }),
      item({ id: "d-new", asked_at: 300 }),
      item({ id: "step:s1:a", kind: "task", asked_at: 5 }),
      item({ id: "d-old", asked_at: 200 }),
      item({ id: "task", kind: "task", asked_at: 2 }),
      item({ id: "merge:o/r#2", kind: "merge" }),
    ]).map((i) => i.id);
    expect(order).toEqual(["d-old", "d-new", "task", "look", "step:s1:a", "merge:o/r#2"]);
  });

  it("counts each chat from the server's counts_by_session, a pop-up left to the row's pause", () => {
    const counts = aeOpenCardCounts({
      counts_by_session: { s1: 3, s2: 1, s3: 1 },
      items: [item({ id: "prompt:e1", kind: "prompt", session_id: "s3" })],
    });
    expect([...counts]).toEqual([
      ["s1", 3],
      ["s2", 1],
    ]);
  });

  it("cuts a notification's text to 120 characters", () => {
    const long = "x".repeat(200);
    expect(aeNotifyText(long)).toHaveLength(120);
    expect(aeNotifyText(long).endsWith("…")).toBe(true);
    expect(aeNotifyText("  short\n text ")).toBe("short text");
  });

  it("finds a chat's open question card for its notification, never a step", async () => {
    const items = [
      item({ id: "step:s1:t1", kind: "task" }),
      item({ id: "card_b", session_id: "s1", asked_at: 300 }),
      item({ id: "card_a", session_id: "s1", asked_at: 200 }),
    ];
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items, counts: {}, total: 3, degraded: [] }),
    });
    const client = new QueryClient();
    expect((await aeWaitingCardFor(client, "s1"))?.id).toBe("card_a");
    expect(await aeWaitingCardFor(client, "s9")).toBeNull();
  });

  it("finds a chat's secret request for its notification", async () => {
    const items = [item({ id: "secret:x", kind: "secret", session_id: "s1" })];
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items, counts: {}, total: 1, degraded: [] }),
    });
    expect((await aeWaitingCardFor(new QueryClient(), "s1"))?.id).toBe("secret:x");
  });

  it("finds a chat's access request for its notification, and never calls it a card", async () => {
    const access = item({ id: "access:x", kind: "access", session_id: "s1" });
    expect(aeWaitingIsCard(access)).toBe(false);
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [access], counts: {}, total: 1, degraded: [] }),
    });
    expect((await aeWaitingCardFor(new QueryClient(), "s1"))?.id).toBe("access:x");
  });

  it("finds only a card asked since the chat started running (review round 1)", async () => {
    const items = [
      item({ id: "card_old", session_id: "s1", asked_at: 100 }),
      item({ id: "card_new", session_id: "s1", asked_at: 500 }),
    ];
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items, counts: {}, total: 2, degraded: [] }),
    });
    const client = new QueryClient();
    expect((await aeWaitingCardFor(client, "s1", 400_000))?.id).toBe("card_new");
    expect(await aeWaitingCardFor(client, "s1", 600_000)).toBeNull();
  });

  it("answers none when the list cannot be read", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect(await aeWaitingCardFor(new QueryClient(), "s1")).toBeNull();
  });

  it("captions a picture with its file name", () => {
    expect(aeWaitingPictureName("/home/u/out/happy.png")).toBe("Happy");
  });

  it("finds a step's card, or the step itself, in its own chat only", () => {
    const items = [
      item({ id: "card_x", session_id: "s1" }),
      item({ id: "step:s1:t2", kind: "task", session_id: "s1" }),
      item({ id: "step:s2:t3", kind: "task", session_id: "s2" }),
    ];
    expect(aeWaitingForStep(items, "s1", { id: "t1", cardId: "card_x" })?.id).toBe("card_x");
    expect(aeWaitingForStep(items, "s1", { id: "t2" })?.id).toBe("step:s1:t2");
    expect(aeWaitingForStep(items, "s1", { id: "t3" })).toBeNull();
    expect(aeWaitingForStep(items, null, { id: "t2" })).toBeNull();
  });

  it("lists one chat's question cards newest first, without merges, stops or steps", () => {
    const ids = aeChatQuestions(
      [
        item({ id: "old", asked_at: 100 }),
        item({ id: "other-chat", session_id: "s2", asked_at: 900 }),
        item({ id: "look", kind: "look", asked_at: 300 }),
        item({ id: "merge:o/r#2", kind: "merge", asked_at: 800 }),
        item({ id: "stopped:s1", kind: "stopped", asked_at: 700 }),
        item({ id: "step:s1:t1", kind: "task", asked_at: 600 }),
        item({ id: "task", kind: "task", asked_at: 200 }),
      ],
      "s1",
    ).map((i) => i.id);
    expect(ids).toEqual(["look", "task", "old"]);
    expect(aeChatQuestions(undefined, "s1")).toEqual([]);
    expect(aeChatQuestions([item({})], null)).toEqual([]);
  });

  it("splits a card's words after its first question", () => {
    expect(aeQuestionParts("What budget? 247 events wait. Is $5 enough?")).toEqual({
      question: "What budget?",
      detail: "247 events wait. Is $5 enough?",
    });
    expect(aeQuestionParts("Add two lines")).toEqual({ question: "Add two lines", detail: "" });
    expect(aeQuestionParts("Ship it?")).toEqual({ question: "Ship it?", detail: "" });
  });
});

describe("what is on the user in one chat", () => {
  /** The plan sample (reachable user steps s11 and s17, server on_you 2) with cards and messages. */
  function view(cards: Record<string, string> = {}, messages: Record<string, string> = {}) {
    return parseAeProgress({
      ...AE_PROGRESS_PLAN_SAMPLE,
      asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((ask) => ({
        ...ask,
        message_id: messages[ask.id] ?? ask.message_id,
        checkpoints: ask.checkpoints.map((step) =>
          cards[step.id] ? { ...step, card_id: cards[step.id] } : step,
        ),
      })),
    })!;
  }
  const budget = item({ id: "card_budget", asked_at: 200 });

  it("reads the track's count from the list, the chat and its family", () => {
    const list = { counts_by_session: { s1: 2, kid: 1, other: 4 } };
    expect(aeOnYouCount(list, "s1")).toBe(2);
    expect(aeOnYouCount(list, "s1", new Set(["kid"]))).toBe(3);
    expect(aeOnYouCount(undefined, "s1")).toBe(0);
    expect(aeOnYouCount(list, null)).toBe(0);
  });

  it("leaves out of Your move the steps whose card is listed", () => {
    const names = (moves: { name: string }[]) => moves.map((step) => step.name);
    expect(names(aeMovesWithoutCard(view(), [budget], "s1"))).toEqual([
      "Vote on Follow, On-sale, Access",
      "Send the Find the Others reply",
    ]);
    expect(names(aeMovesWithoutCard(view({ s11: "card_budget" }), [budget], "s1"))).toEqual([
      "Send the Find the Others reply",
    ]);
    // A card that is not listed any more was answered: an older view never rebuilds its step.
    expect(names(aeMovesWithoutCard(view({ s11: "card_gone" }), [budget], "s1"))).toEqual([
      "Send the Find the Others reply",
    ]);
  });

  it("never rebuilds a step that names a card, listed, queued or gone; only a step with none", () => {
    const withCard = view({ s11: "card_budget" });
    const stepIds = (rows: { id: string }[]) => rows.map((i) => i.id);
    const queuedCard = item({ id: "card_budget", asked_at: 200 });
    expect(stepIds(aeInboxItems([], withCard, "s1", undefined, [queuedCard]))).not.toContain(
      "step:s1:s11",
    );
    // The card is answered and sent while the view is still the one from before (2026-12-16).
    expect(stepIds(aeInboxItems([], withCard, "s1"))).toEqual(["step:s1:s17"]);
    expect(stepIds(aeInboxItems([], view(), "s1"))).toContain("step:s1:s11");
    const kid = item({ id: "card_budget", session_id: "kid", asked_at: 200 });
    expect(stepIds(aeInboxItems([], withCard, "s1", new Set(["kid"]), [kid]))).not.toContain(
      "step:s1:s11",
    );
    const other = item({ id: "card_other", asked_at: 200 });
    expect(stepIds(aeInboxItems([], view(), "s1", undefined, [other]))).toContain("step:s1:s11");
  });

  it("still lists a step whose card is closed when the server's own list has it", () => {
    const open = item({ id: "step:s1:s11", kind: "task", session_id: "s1" });
    const rows = aeInboxItems([open], view({ s11: "card_gone" }), "s1").map((i) => i.id);
    expect(rows).toContain("step:s1:s11");
  });

  it("jumps a step to the message that set its ask, when the record names one", () => {
    const named = view({}, { r6: "item 7" });
    const step = (id: string) => aeProgressSteps(named).find((one) => one.id === id)!;
    expect(aeStepMessageUrl(named, "s1", step("s17"))).toBe("/c/s1?message=item%207");
    expect(aeStepMessageUrl(named, "s1", step("s11"))).toBeNull();
    expect(aeStepMessageUrl(named, null, step("s17"))).toBeNull();
  });
});

describe("a wait on a pull request's merge", () => {
  const step = (id: string, owner: string) => ({
    id,
    name: `Step ${id}`,
    owner,
    kind: "wait",
    state: "running",
  });
  const view = parseAeProgress({
    asks: [
      { id: "a", title: "Ship", checkpoints: [step("eo-merge", "pr:o/r#378")] },
      { id: "b", title: "Review", checkpoints: [step("look", "user")] },
    ],
    counts: { done: 0, running: 2, total: 2, left: 2, on_you: 2 },
    machine_unknown: 0,
    finish: {},
  })!;

  it("is no step to tick, while a step of the user's still is", () => {
    expect(aeMovesWithoutCard(view, [], "s1").map((s) => s.id)).toEqual(["look"]);
    expect(aeInboxItems([], view, "s1").map((i) => i.id)).toEqual(["step:s1:look"]);
  });

  const listed = (session_id: string, id: string) => item({ id, session_id, choices: [] });

  it("makes no row when the waiting list names it either", () => {
    const rows = aeInboxItems(
      [listed("s1", "step:s1:eo-merge"), listed("s1", "step:s1:look")],
      view,
      "s1",
    );
    expect(rows.map((i) => i.id)).toEqual(["step:s1:look"]);
  });

  it("keeps a family chat's merge line, while this chat's own stays on the dock", () => {
    const merges = [listed("s1", "merge:o/r#1"), listed("kid", "merge:o/r#2")];
    expect(aeInboxItems(merges, null, "s1", new Set(["kid"])).map((i) => i.id)).toEqual([
      "merge:o/r#2",
    ]);
  });

  it("still counts as on the user, as the server counts it", () => {
    expect(aeOnYouCount({ counts_by_session: { s1: 2 } }, "s1")).toBe(2);
  });
});

describe("a merge wait that merges on its own", () => {
  const pr = {
    url: "https://github.com/o/r/pull/625",
    repo: "o/r",
    number: 625,
    head: "a".repeat(40),
    state: "open",
    checks_passed: 1,
    checks_total: 4,
  };
  const merging = item({ id: "prstep:s1:m", kind: "task", pr, merging: true });
  const other = item({ id: "prstep:s2:m", kind: "task", pr, merging: true, session_id: "s2" });
  const plain = item({ id: "prstep:s1:n", kind: "task", pr });

  it("is no item on the owner, here or in another chat's list", () => {
    expect(aeInboxItems([merging, other, plain], null, "s1").map((i) => i.id)).toEqual([
      "prstep:s1:n",
    ]);
    expect(aeCountsBySession({ items: [merging, other, plain] })).toEqual({ s1: 1 });
  });

  it("is a merging row in its own chat only", () => {
    const rows = aeMergingRows([merging, other, plain], "s1");
    expect(rows.map((row) => [row.item.id, row.pr.number, row.pr.checksTotal])).toEqual([
      ["prstep:s1:m", 625, 4],
    ]);
    expect(aeMergingRows([merging], null)).toEqual([]);
  });

  it("takes a look card whose yes is in off the questions, one row per pull request", () => {
    const look = item({ id: "c1", kind: "look", pr, merging: true });
    const stopped = item({ id: "c2", kind: "look", merge_stalled: true });
    expect(aeChatQuestions([look, stopped], "s1").map((q) => q.id)).toEqual(["c2"]);
    expect(aeInboxItems([look], null, "s1")).toEqual([]);
    expect(aeCountsBySession({ items: [look, stopped] })).toEqual({ s1: 1 });
    expect(aeMergingRows([look, merging], "s1").map((row) => row.item.id)).toEqual(["c1"]);
  });
});

describe("a merge that is not ready yet (2026-12-22)", () => {
  const pr = { url: "https://github.com/acme/site/pull/5", repo: "acme/site", number: 5 };
  const quiet = item({ id: "prstep:s1:m", kind: "task", pr, getting_ready: true });
  const other = item({
    id: "prstep:s2:m",
    kind: "task",
    pr,
    getting_ready: true,
    session_id: "s2",
  });
  const plain = item({ id: "prstep:s1:n", kind: "task", pr });

  it("is in no list of moves and no count", () => {
    expect(aeInboxItems([quiet, other, plain], null, "s1").map((i) => i.id)).toEqual([
      "prstep:s1:n",
    ]);
    expect(aeCountsBySession({ items: [quiet, other, plain] })).toEqual({ s1: 1 });
  });

  it("takes a look card with nothing to press off the questions, first on its line", () => {
    const look = item({ id: "c1", kind: "look", pr, getting_ready: true });
    expect(aeChatQuestions([look], "s1")).toEqual([]);
    // A reply being typed for it keeps it.
    expect(aeChatQuestions([look], "s1", undefined, "c1").map((q) => q.id)).toEqual(["c1"]);
    expect(aeInboxItems([look], null, "s1")).toEqual([]);
    expect(aeCountsBySession({ items: [look] })).toEqual({});
    expect(aeGettingReadyRows([quiet, look], "s1").map((r) => r.item.id)).toEqual(["c1"]);
    const second = { ...look, id: "c2" };
    const rows = aeGettingReadyRows([look, quiet, second], "s1");
    expect(rows.map((r) => r.item.id)).toEqual(["c1", "c2"]);
  });

  it("is a quiet line in its own chat only, and not once the yes is in", () => {
    expect(aeGettingReadyRows([quiet, other, plain], "s1").map((r) => r.item.id)).toEqual([
      "prstep:s1:m",
    ]);
    expect(aeGettingReadyRows([{ ...quiet, merging: true }], "s1")).toEqual([]);
    expect(aeMergingRows([quiet], "s1")).toEqual([]);
  });

  it("a held press shows in its chat, its lead and the master chat, and not once it is a yes", () => {
    const kept = { at: 1, head: HEAD_A, until: 9 };
    const held = {
      ...quiet,
      merging: true,
      pr: { ...(quiet.pr as object), kept },
    } as AeWaitingItem;
    const ids = (...args: [string, ReadonlySet<string>?, boolean?]) =>
      aeKeptRows([held, quiet], ...args).map((r) => r.item.id);
    expect(ids("s1")).toEqual(["prstep:s1:m"]);
    expect(ids("lead", new Set(["s1"]))).toEqual(["prstep:s1:m"]);
    expect(ids("master", undefined, true)).toEqual(["prstep:s1:m"]);
    expect(ids("s2")).toEqual([]);
    const yes = { at: 1, head: HEAD_A, covers_look: false };
    const said = { ...held, pr: { ...(held.pr as object), head: HEAD_A, yes } } as AeWaitingItem;
    expect(aeKeptRows([said], "s1")).toEqual([]);
  });
});
