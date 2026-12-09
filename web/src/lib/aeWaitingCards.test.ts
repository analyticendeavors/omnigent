import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  type AeWaitingItem,
  aeCardAnswerPending,
  answerAeCard,
  answerAeCardOnce,
  aeNotifyText,
  aeStripParts,
  aeWaitingCardFor,
  aeWaitingForStep,
  aeWaitingIsCard,
  aeWaitingOrder,
  aeWaitingPictureName,
  aeWaitingPr,
  aeWaitingSub,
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

  it("names the first three and counts the rest", () => {
    const items = ["a", "b", "c", "d", "e"].map((t) => item({ id: t, text: t }));
    const text = (parts: { names: { text: string }[]; more: number }) => [
      ...parts.names.map((name) => name.text),
      parts.more,
    ];
    expect(text(aeStripParts(items))).toEqual(["a", "b", "c", 2]);
    expect(text(aeStripParts(items.slice(0, 2)))).toEqual(["a", "b", 0]);
  });

  it("reads a merge item's pull request and writes its lines", () => {
    const merge = item({
      id: "merge:AnalyticEndeavors/omnigent-ae#627",
      kind: "merge",
      asked_at: 1_000_000,
    });
    expect(aeWaitingPr(merge)).toEqual({ repo: "analyticendeavors/omnigent-ae", number: 627 });
    expect(aeWaitingSub(merge, 1_000_000_000 + 6 * 86_400_000)).toBe("omnigent-ae · green · 6 d");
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

  it("leaves the strip names whole for the strip to cut, one ellipsis each", () => {
    const items = [
      item({ id: "a", text: "Ship the same beak fix\n on Happy, Penny and Riff, or redo some?" }),
      item({ id: "b", text: "d" }),
    ];
    expect(aeStripParts(items, 5).names).toEqual([
      { id: "a", text: "Ship the same beak fix on Happy, Penny and Riff, or redo some?" },
      { id: "b", text: "d" },
    ]);
    expect(aeStripParts(items, 5).more).toBe(3);
  });

  it("answers none when the list cannot be read", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect(await aeWaitingCardFor(new QueryClient(), "s1")).toBeNull();
  });
});

describe("answerAeCardOnce", () => {
  it("sends one post per card while the first is out, and allows a new one once it settles", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockReset();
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

