import { describe, expect, it } from "vitest";
import { aeShouldRevealTop } from "./aeRevealTop";

const base = { atBottom: true, cardTop: -340, scrollerTop: 0, done: false };

describe("aeShouldRevealTop", () => {
  it("reveals a card whose top is above the view when pinned to the bottom", () => {
    expect(aeShouldRevealTop(base)).toBe(true);
  });
  it("leaves a card that fits", () => {
    expect(aeShouldRevealTop({ ...base, cardTop: 120 })).toBe(false);
  });
  it("leaves a view the person scrolled up", () => {
    expect(aeShouldRevealTop({ ...base, atBottom: false })).toBe(false);
  });
  it("runs once", () => {
    expect(aeShouldRevealTop({ ...base, done: true })).toBe(false);
  });
});
