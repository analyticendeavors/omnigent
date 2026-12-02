import { describe, expect, it } from "vitest";
import { aeChatViewBottom, aeQuestionBelowView, AE_CHAT_FADE_PX } from "./aeJumpPill";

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

describe("aeChatViewBottom", () => {
  it("stops the readable view above the fade, so a row in the fade counts as below", () => {
    expect(AE_CHAT_FADE_PX).toBe(32);
    const viewBottom = aeChatViewBottom(800);
    expect(viewBottom).toBe(768);
    expect(aeQuestionBelowView({ targetTop: 766, viewBottom })).toBe(false);
    expect(aeQuestionBelowView({ targetTop: 768, viewBottom })).toBe(true);
    expect(aeQuestionBelowView({ targetTop: 798, viewBottom })).toBe(true);
  });
});
