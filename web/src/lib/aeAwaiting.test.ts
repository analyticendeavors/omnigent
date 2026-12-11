import { describe, expect, it } from "vitest";
import { aeAwaitingState, aeFamilyAwaiting } from "./aeAwaiting";

// Review round 1 on PR 822: a folded lead with only its own cards said "2 questions in this
// family"; only hidden sessions make the count a family's.
describe("aeFamilyAwaiting", () => {
  it("keeps a folded lead's own cards its own when no hidden session waits", () => {
    const own = aeAwaitingState(0, 2);
    expect(aeFamilyAwaiting(own, { count: 0, cards: 0 })).toBe(own);
  });

  it("marks the family when a hidden session waits, adding the lead's own", () => {
    expect(aeFamilyAwaiting(aeAwaitingState(0, 2), { count: 1, cards: 0 })).toEqual({
      kind: "awaiting",
      count: 1,
      cards: 2,
      family: true,
    });
    expect(aeFamilyAwaiting(null, { count: 0, cards: 1 })).toEqual({
      kind: "awaiting",
      count: 0,
      cards: 1,
      family: true,
    });
  });

  it("leaves an open lead and a quiet family as they are", () => {
    const running = { kind: "running" };
    expect(aeFamilyAwaiting(running, null)).toBe(running);
    expect(aeFamilyAwaiting(running, { count: 0, cards: 0 })).toBe(running);
    expect(aeFamilyAwaiting(null, { count: 0, cards: 0 })).toBeNull();
  });
});
