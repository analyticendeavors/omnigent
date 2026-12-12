import { describe, expect, it } from "vitest";
import { TRANSCRIPT_SCROLLBAR_DRAG_EVENT } from "@/pages/TranscriptScrollbar";
import {
  AE_ANSWER_HANDOFF_MS,
  AE_SCROLLBAR_DRAG_EVENT,
  aeFollowsAnswer,
  aeShouldHoldTop,
  aeShouldRevealTop,
} from "./aeRevealTop";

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

describe("aeShouldHoldTop", () => {
  const held = { cardHeight: 600, viewHeight: 580, userScrolled: false, topOffset: -40 };
  it("scrolls back when the card top drifted off the view top", () => {
    expect(aeShouldHoldTop(held)).toBe(true);
    expect(aeShouldHoldTop({ ...held, topOffset: 30 })).toBe(true);
  });
  it("leaves a card whose top is in place", () => {
    expect(aeShouldHoldTop({ ...held, topOffset: 0 })).toBe(false);
  });
  it("leaves a card that now fits, with the space under it", () => {
    expect(aeShouldHoldTop({ ...held, viewHeight: 700 })).toBe(false);
    expect(aeShouldHoldTop({ ...held, viewHeight: 640, spaceBelow: 40 })).toBe(false);
  });
  it("leaves a view with no height", () => {
    expect(aeShouldHoldTop({ ...held, viewHeight: 0 })).toBe(false);
  });
  it("ignores a drift of one pixel and acts from two", () => {
    for (const topOffset of [1, -1]) expect(aeShouldHoldTop({ ...held, topOffset })).toBe(false);
    for (const topOffset of [2, -2]) expect(aeShouldHoldTop({ ...held, topOffset })).toBe(true);
  });
  it("leaves a view the person scrolled by hand", () => {
    expect(aeShouldHoldTop({ ...held, userScrolled: true })).toBe(false);
  });
});

describe("aeFollowsAnswer", () => {
  const answered = { now: 10_000, handoffAt: 9_000, handScrolledSince: false };
  it("follows within the window after an answer", () => {
    expect(aeFollowsAnswer(answered)).toBe(true);
    expect(aeFollowsAnswer({ ...answered, now: 9_000 + AE_ANSWER_HANDOFF_MS - 1 })).toBe(true);
  });
  it("leaves the view once the window is over", () => {
    expect(aeFollowsAnswer({ ...answered, now: 9_000 + AE_ANSWER_HANDOFF_MS })).toBe(false);
    expect(aeFollowsAnswer({ ...answered, now: 60_000 })).toBe(false);
  });
  it("leaves the view after a scroll by hand since the answer", () => {
    expect(aeFollowsAnswer({ ...answered, handScrolledSince: true })).toBe(false);
  });
  it("needs an answer to follow", () => {
    expect(aeFollowsAnswer({ ...answered, handoffAt: null })).toBe(false);
  });
  it("is five seconds", () => {
    expect(AE_ANSWER_HANDOFF_MS).toBe(5000);
  });
});

describe("AE_SCROLLBAR_DRAG_EVENT", () => {
  it("is the transcript scrollbar's drag event", () => {
    expect(AE_SCROLLBAR_DRAG_EVENT).toBe(TRANSCRIPT_SCROLLBAR_DRAG_EVENT);
  });
});
