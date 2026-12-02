import { describe, expect, it } from "vitest";
import {
  AE_EXPLAIN_MORE_FEEDBACK,
  AE_EXPLAIN_MORE_FEEDBACK_V1,
  aeIsExplainMore,
} from "./aeExplainMore";

describe("aeIsExplainMore", () => {
  it.each([AE_EXPLAIN_MORE_FEEDBACK, AE_EXPLAIN_MORE_FEEDBACK_V1])(
    "is true for a decline that carries the exact feedback (%#)",
    (feedback) => {
      expect(aeIsExplainMore({ action: "decline", content: { feedback } })).toBe(true);
    },
  );

  it("tells the agent where a choice's details go, and that a line break splits them", () => {
    expect(AE_EXPLAIN_MORE_FEEDBACK.startsWith(AE_EXPLAIN_MORE_FEEDBACK_V1)).toBe(true);
    expect(AE_EXPLAIN_MORE_FEEDBACK).toContain("that choice's description");
    expect(AE_EXPLAIN_MORE_FEEDBACK).toContain("then a line break, then the details");
  });

  it.each([
    { action: "decline", content: { feedback: "Split the plan." } },
    {
      action: "decline",
      content: { feedback: AE_EXPLAIN_MORE_FEEDBACK_V1.replace("ask again.", "ask again") },
    },
    { action: "decline", content: { feedback: `${AE_EXPLAIN_MORE_FEEDBACK} ` } },
    { action: "accept", content: { feedback: AE_EXPLAIN_MORE_FEEDBACK } },
    { action: "accept", content: { feedback: AE_EXPLAIN_MORE_FEEDBACK_V1 } },
    { action: "accept" },
    { action: "decline" },
  ])("is false for %o", (response) => {
    expect(aeIsExplainMore(response)).toBe(false);
  });
});
