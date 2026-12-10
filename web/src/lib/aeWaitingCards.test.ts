import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  type AeWaitingItem,
  aeCardAnswerPending,
  aeChatQuestions,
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
  answerAeCard,
  answerAeCardOnce,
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

  it("counts each chat's open question cards, never a step, a merge or a stopped chat", () => {
    const counts = aeOpenCardCounts([
      item({ id: "card_a", session_id: "s1" }),
      item({ id: "card_b", kind: "look", session_id: "s1" }),
      item({ id: "card_c", kind: "task", session_id: "s2" }),
      item({ id: "step:s3:t1", kind: "task", session_id: "s3" }),
      item({ id: "stopped:s4", kind: "stopped", session_id: "s4" }),
      item({ id: "merge:o/r#2", kind: "merge", session_id: null }),
    ]);
    expect([...counts]).toEqual([
      ["s1", 2],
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

  it("says Already answered only for a settled card; other 409s keep the server's words", async () => {
    const refuse = (message: string) =>
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({ error: { code: "conflict", message } }),
      });
    refuse("that question was already answered or closed");
    await expect(answerAeCard("card_1", "x")).rejects.toMatchObject({
      status: 409,
      message: "Already answered",
      answered: true,
    });
    refuse(
      "Wall deploy is archived, so it takes no new messages from you; nothing was posted. Tell the user, who can reopen it from its own page.",
    );
    await expect(answerAeCard("card_1", "x")).rejects.toMatchObject({
      status: 409,
      message: "Wall deploy is archived, so it takes no new messages from you; nothing was posted.",
      answered: false,
    });
  });
});

describe("answerAeCardOnce", () => {
  it("sends one post per card while the first is out, and allows a new one once it settles", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    const first = answerAeCardOnce("card_g", "Ship all");
    expect(first).not.toBeNull();
    expect(answerAeCardOnce("card_g", "Ship all")).toBeNull();
    expect(aeCardAnswerPending("card_g")).toBe(true);
    // Another card is not held up by it.
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) } as Response);
    await answerAeCardOnce("card_other", "Yes");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    finish({ ok: true, status: 200, json: async () => ({}) } as Response);
    await first;
    expect(aeCardAnswerPending("card_g")).toBe(false);

    // After an error the card is free again too.
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: "boom" } }),
    } as Response);
    await expect(answerAeCardOnce("card_g", "Ship all")).rejects.toThrow("boom");
    expect(aeCardAnswerPending("card_g")).toBe(false);
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) } as Response);
    await answerAeCardOnce("card_g", "Ship all");
    expect(fetchMock).toHaveBeenCalledTimes(4);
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

  it("counts each question once and each step no question covers", () => {
    expect(aeOnYouCount(view(), [budget], "s1")).toBe(3);
    expect(aeOnYouCount(view({ s11: "card_budget" }), [budget], "s1")).toBe(2);
    expect(aeOnYouCount(view({ s11: "card_budget", s17: "card_x" }), [budget], "s1")).toBe(2);
    // Another chat's card, a step item and a merge are not this chat's questions.
    const others = [
      item({ id: "card_budget", session_id: "s2" }),
      item({ id: "step:s1:s17", kind: "task" }),
      item({ id: "merge:o/r#1", kind: "merge" }),
    ];
    expect(aeOnYouCount(view({ s11: "card_budget" }), others, "s1")).toBe(2);
  });

  it("counts the questions alone with no record or an older server's view", () => {
    expect(aeOnYouCount(null, [budget], "s1")).toBe(1);
    expect(aeOnYouCount(undefined, undefined, "s1")).toBe(0);
    expect(aeOnYouCount(view(), [budget], null)).toBe(0 + 2);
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
    // A card that is not open any more covers nothing.
    expect(names(aeMovesWithoutCard(view({ s11: "card_gone" }), [budget], "s1"))).toHaveLength(2);
  });

  it("jumps a step to the message that set its ask, when the record names one", () => {
    const named = view({}, { r6: "item 7" });
    const step = (id: string) => aeProgressSteps(named).find((one) => one.id === id)!;
    expect(aeStepMessageUrl(named, "s1", step("s17"))).toBe("/c/s1?message=item%207");
    expect(aeStepMessageUrl(named, "s1", step("s11"))).toBeNull();
    expect(aeStepMessageUrl(named, null, step("s17"))).toBeNull();
  });
});
