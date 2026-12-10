import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  aeAnswerName,
  aeClearedText,
  aeItemMarkers,
  aeMarkersIn,
  aeOrdinal,
  aeQueuedAnswers,
  aeQueuedPosition,
  aeStepDoneLine,
  aeStripMarkers,
  aeWithMarker,
  answerAeCardForClient,
  dismissAeItem,
  explainAeCard,
} from "@/lib/aeWaitingActions";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

const item = (over: Partial<AeWaitingItem>): AeWaitingItem => ({
  id: "card_nav",
  kind: "vote",
  text: "Holiday navigation? Two layouts.",
  choices: [],
  pictures: [],
  session_id: "conv_a",
  session_title: "Drizzle search build",
  asked_at: 1,
  url: "/c/conv_a",
  tag: "holiday-nav",
  ...over,
});
const STEP = item({ id: "step:conv_a:s7", kind: "task", text: "Run the tests", tag: null });

function respond(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

beforeEach(() => fetchMock.mockReset());

describe("markers", () => {
  it("names a card by id, a vote also by tag, and a step by its own id", () => {
    expect(aeItemMarkers(item({}))).toEqual([
      { type: "card", value: "card_nav" },
      { type: "vote", value: "holiday-nav" },
    ]);
    expect(aeItemMarkers(STEP)).toEqual([{ type: "step", value: "s7" }]);
    expect(aeItemMarkers(item({ id: "merge:o/r#3", kind: "merge" }))).toEqual([]);
  });

  it("adds a marker once, finds and strips them", () => {
    const line = aeWithMarker("Done: x.", { type: "step", value: "s7" });
    expect(line).toBe("Done: x. [step s7]");
    expect(aeWithMarker(line, { type: "step", value: "s7" })).toBe(line);
    expect(aeMarkersIn("a [vote holiday-nav] b [card c1]")).toEqual([
      { type: "vote", value: "holiday-nav" },
      { type: "card", value: "c1" },
    ]);
    expect(aeStripMarkers("Two rows (1B). [vote holiday-nav]")).toBe("Two rows (1B).");
  });

  it("writes a step's Done line with what was pasted", () => {
    expect(aeStepDoneLine(STEP)).toBe("Done: Run the tests. [step s7]");
    expect(aeStepDoneLine(STEP, " 3 failed ")).toBe("Done: Run the tests. 3 failed [step s7]");
  });
});

describe("the queue match", () => {
  const queued = [
    { conversationId: "conv_b", text: "other [vote holiday-nav]" },
    { conversationId: "conv_a", text: "first" },
    { conversationId: "conv_a", text: "Two rows (1B). [vote holiday-nav]" },
  ];

  it("places an item's answer in its own chat's queue", () => {
    expect(aeQueuedPosition(item({}), queued)).toBe(2);
    expect(aeQueuedAnswers(queued[2]!, [item({})])?.id).toBe("card_nav");
    // Another chat's line with the same tag answers nothing here.
    expect(aeQueuedAnswers(queued[0]!, [item({})])).toBeNull();
  });

  it("never ticks on a failed send", () => {
    const failed = [{ conversationId: "conv_a", text: "x [card card_nav]", requiresRetry: true }];
    expect(aeQueuedPosition(item({}), failed)).toBeNull();
    expect(aeQueuedAnswers(failed[0]!, [item({})])).toBeNull();
  });

  it("names the item for the chip, and counts in words", () => {
    expect(aeAnswerName(item({}))).toBe("Holiday navigation vote");
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(aeOrdinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
    ]);
    expect(aeClearedText("already_done")).toBe("Cleared as already done; the chat is told");
  });
});

describe("the write routes", () => {
  it("answers with deliver client and returns the line", async () => {
    fetchMock.mockResolvedValue(respond({ ok: true, message: "Answer ... [card card_nav]" }));
    await expect(answerAeCardForClient("card_nav", "1B")).resolves.toBe(
      "Answer ... [card card_nav]",
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/v1/ae/cards/card_nav/answer");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body)).toEqual({ answer: "1B", deliver: "client" });
  });

  it("posts explain, card dismiss and step dismiss with their bodies", async () => {
    fetchMock.mockResolvedValue(respond({ ok: true, message: "line" }));
    await explainAeCard("card_nav");
    await dismissAeItem(item({}), "not_needed");
    await dismissAeItem(STEP, "wrong_ask");
    expect(fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body)])).toEqual([
      ["/v1/ae/cards/card_nav/explain", {}],
      ["/v1/ae/cards/card_nav/dismiss", { reason: "not_needed" }],
      ["/v1/ae/steps/dismiss", { session_id: "conv_a", step_id: "s7", reason: "wrong_ask" }],
    ]);
    expect(dismissAeItem(item({ id: "stopped:conv_a", kind: "stopped" }), "not_needed")).toBeNull();
  });

  it("says a settled item is already answered, and a gone one is gone", async () => {
    fetchMock.mockResolvedValueOnce(
      respond({ error: { message: "that question was already answered or closed" } }, 409),
    );
    await expect(explainAeCard("c")).rejects.toMatchObject({ status: 409, answered: true });
    fetchMock.mockResolvedValueOnce(respond({}, 404));
    await expect(explainAeCard("c")).rejects.toMatchObject({ message: "This question is gone" });
    fetchMock.mockResolvedValueOnce(respond({ ok: true }));
    await expect(explainAeCard("c")).rejects.toThrow(/no line for the chat/);
  });
});
