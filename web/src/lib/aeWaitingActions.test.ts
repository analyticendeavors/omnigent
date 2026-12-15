import { describe, expect, it } from "vitest";

import {
  aeAnswerLine,
  aeAnswerName,
  aeCardClearedLine,
  aeClearedText,
  aeExplainLine,
  aeItemMarkers,
  aeMarkersIn,
  aeOrdinal,
  aeQueuedAnswers,
  aeQueuedClear,
  aeQueuedExplain,
  aeQueuedPosition,
  aeQueuedRetry,
  aeStepClearedLine,
  aeStepDoneLine,
  aeStripFormatChars,
  aeStripMarkers,
  aeWithMarker,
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
    // Only a marker that ends a line counts, as the server reads it.
    expect(aeMarkersIn("a [vote holiday-nav] b [card c1]")).toEqual([
      { type: "card", value: "c1" },
    ]);
    expect(aeMarkersIn("Hold [vote holiday-nav]\nnotes under it [card c1] \n")).toEqual([
      { type: "vote", value: "holiday-nav" },
      { type: "card", value: "c1" },
    ]);
    expect(aeStripMarkers("Two rows (1B). [vote holiday-nav]")).toBe("Two rows (1B).");
  });

  it("skips markers on quoted lines and inside code fences", () => {
    expect(aeMarkersIn("> Hold [card c1]\nok")).toEqual([]);
    expect(aeMarkersIn("```\nHold [card c1]\n```\nGo [card c2]")).toEqual([
      { type: "card", value: "c2" },
    ]);
    expect(aeMarkersIn("~~~~ md\nx [card c1]\n~~~\nstill code [card c3]\n~~~~")).toEqual([]);
    expect(aeMarkersIn("```js `inline` [card c4]")).toEqual([{ type: "card", value: "c4" }]);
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

describe("the queue match counts only lines that can still go", () => {
  it("counts the position over eligible messages, skipping a failed send ahead of it", () => {
    const queued = [
      { conversationId: "conv_a", text: "stuck", requiresRetry: true },
      { conversationId: "conv_a", text: "first" },
      { conversationId: "conv_a", text: "Yes [card card_nav]" },
    ];
    expect(aeQueuedPosition(item({}), queued)).toBe(2);
  });

  it("never reads a clear or an Explain more line as an answer", () => {
    const card = item({ kind: "decision", tag: null });
    const clear = { conversationId: "conv_a", text: aeCardClearedLine(card, "not_needed") };
    const explain = { conversationId: "conv_a", text: aeExplainLine(card) };
    expect(aeQueuedPosition(card, [clear, explain])).toBeNull();
    expect(aeQueuedAnswers(clear, [card])).toBeNull();
    expect(aeQueuedClear(card, [clear])).toBe(true);
    expect(aeQueuedExplain(card, [explain])).toBe(true);
    expect(aeQueuedClear(card, [{ ...clear, requiresRetry: true }])).toBe(false);
  });
});

describe("the chat's lines match the server's words", () => {
  const card = item({ kind: "decision", text: 'Ship "v2" with C:\\temp?', tag: null });

  it("writes the answer, Explain more and clear lines with the question quoted", () => {
    expect(aeAnswerLine(card, "Yes")).toBe(
      'Answer to your question "Ship \\"v2\\" with C:\\\\temp?": Yes [card card_nav]',
    );
    expect(aeExplainLine(card)).toBe(
      'Explain more about your question "Ship \\"v2\\" with C:\\\\temp?": the user asked from the ' +
        "card. File it again with ask_later with more words, then close this one with " +
        "close_card. [card card_nav]",
    );
    expect(aeCardClearedLine(card, "wrong_ask")).toBe(
      'The user cleared your question "Ship \\"v2\\" with C:\\\\temp?": the ask was wrong. ' +
        "[card card_nav]",
    );
    expect(aeStepClearedLine("Run the tests", "s7", "already_done")).toBe(
      'The user cleared the step "Run the tests": already done. Mark it done or dropped in ' +
        "set_progress. [step s7]",
    );
  });

  it("counts a card's failed answer line for Retry apart from its queue position", () => {
    const line = { conversationId: "conv_a", text: aeAnswerLine(card, "Yes"), requiresRetry: true };
    expect(aeQueuedPosition(card, [line])).toBeNull();
    expect(aeQueuedRetry(card, [line])).toBe(true);
    expect(aeQueuedRetry(card, [{ ...line, requiresRetry: false }])).toBe(false);
    expect(aeQueuedRetry(card, [{ ...line, conversationId: "conv_b" }])).toBe(false);
    expect(aeQueuedRetry(card, [{ ...line, text: aeExplainLine(card) }])).toBe(false);
  });

  it("puts the marker on its own line under an answer of several lines, so a quoted last line still counts", () => {
    const line = aeAnswerLine(card, "Results:\n> export failed");
    expect(line.endsWith("> export failed\n[card card_nav]")).toBe(true);
    expect(aeMarkersIn(line)).toEqual([{ type: "card", value: "card_nav" }]);
    expect(aeQueuedPosition(card, [{ conversationId: "conv_a", text: line }])).toBe(1);
  });
});

describe("invisible format characters", () => {
  it("strips every Cf range the prompt block guards against, and nothing else", () => {
    const hidden = "a\u200Bb\u200Fc\u202Ad\u202Ee\u2060f\u2064g\u2066h\u2069i\uFEFFj";
    expect(aeStripFormatChars(hidden)).toBe("abcdefghij");
    expect(aeStripFormatChars("run\u{E0001}\u{E0041}\u{E007F} it")).toBe("run it");
    expect(aeStripFormatChars("café ✓ 日本\n\ttab")).toBe("café ✓ 日本\n\ttab");
  });
});
