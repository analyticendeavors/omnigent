import { describe, expect, it } from "vitest";
import { aeShouldRevealTop } from "./aeRevealTop";

const base = { atBottom: true, cardHeight: 900, viewHeight: 600, done: false, userScrolled: false };

describe("aeShouldRevealTop", () => {
  it("reveals a card taller than the view when the chat follows the bottom", () => {
    expect(aeShouldRevealTop(base)).toBe(true);
  });
  it("reveals a card that is shorter than the view but not with the space under it", () => {
    expect(aeShouldRevealTop({ ...base, cardHeight: 634, viewHeight: 639, spaceBelow: 39 })).toBe(
      true,
    );
  });
  it("leaves a card that fits with room to spare under it", () => {
    expect(aeShouldRevealTop({ ...base, cardHeight: 500, viewHeight: 639, spaceBelow: 39 })).toBe(
      false,
    );
  });
  it("leaves a card that fits", () => {
    expect(aeShouldRevealTop({ ...base, cardHeight: 300 })).toBe(false);
  });
  it("leaves a view the chat is no longer following", () => {
    expect(aeShouldRevealTop({ ...base, atBottom: false })).toBe(false);
  });
  it("leaves a view the person scrolled by hand", () => {
    expect(aeShouldRevealTop({ ...base, userScrolled: true })).toBe(false);
  });
  it("runs once", () => {
    expect(aeShouldRevealTop({ ...base, done: true })).toBe(false);
  });
  it("does nothing before the scroller has a height", () => {
    expect(aeShouldRevealTop({ ...base, viewHeight: 0 })).toBe(false);
  });
});
