import { describe, expect, it } from "vitest";
import { AE_EXPLAIN_MORE_FEEDBACK, aeIsExplainMore } from "./aeExplainMore";

describe("aeIsExplainMore", () => {
  it("is true for a decline that carries the exact feedback", () => {
    const content = { feedback: AE_EXPLAIN_MORE_FEEDBACK };
    expect(aeIsExplainMore({ action: "decline", content })).toBe(true);
  });

  it.each([
    { action: "decline", content: { feedback: "Split the plan." } },
    { action: "accept", content: { feedback: AE_EXPLAIN_MORE_FEEDBACK } },
    { action: "accept" },
    { action: "decline" },
  ])("is false for %o", (response) => {
    expect(aeIsExplainMore(response)).toBe(false);
  });
});
