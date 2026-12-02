import { describe, expect, it } from "vitest";
import { aeQuestionBelowView } from "./aeJumpPill";

describe("aeQuestionBelowView", () => {
  it("is false above the view and inside it", () => {
    expect(aeQuestionBelowView({ targetTop: -300, viewBottom: 800 })).toBe(false);
    expect(aeQuestionBelowView({ targetTop: 400, viewBottom: 800 })).toBe(false);
  });
  it("is true at the bottom edge and below it", () => {
    expect(aeQuestionBelowView({ targetTop: 800, viewBottom: 800 })).toBe(true);
    expect(aeQuestionBelowView({ targetTop: 1200, viewBottom: 800 })).toBe(true);
  });
});
