import { describe, expect, it } from "vitest";
import { aeAwayNoteOf, aeAwayNoteTitle } from "./aeAwayNote";

const card = {
  v: 1,
  kind: "away",
  at: "08:00",
  total: 3,
  refused: 1,
  rows: [
    { action: "merge", target: "https://github.com/o/r/pull/1", result: "merged" },
    { action: "steer resume", target: "s1", result: "refused" },
  ],
  more: 1,
};

describe("aeAwayNoteOf", () => {
  it("reads the card the server writes", () => {
    expect(aeAwayNoteOf(card)).toEqual({
      kind: "away",
      at: "08:00",
      total: 3,
      refused: 1,
      rows: card.rows,
      more: 1,
    });
  });
  it("refuses anything else", () => {
    expect(aeAwayNoteOf({ ...card, extra: 1 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, kind: "note" })).toBeNull();
    expect(aeAwayNoteOf({ ...card, total: 5 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, at: "8 AM" })).toBeNull();
    expect(
      aeAwayNoteOf({ ...card, rows: [{ ...card.rows[0], who: "x" }, card.rows[1]] }),
    ).toBeNull();
    expect(
      aeAwayNoteOf({ ...card, rows: [{ ...card.rows[0], target: "x".repeat(121) }, card.rows[1]] }),
    ).toBeNull();
  });
  it("refuses a missing, fractional, negative or too large refused count", () => {
    const { refused: _drop, ...noRefused } = card;
    expect(aeAwayNoteOf(noRefused)).toBeNull();
    expect(aeAwayNoteOf({ ...card, refused: 0.5 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, refused: -1 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, refused: 4 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, refused: "1" })).toBeNull();
    expect(aeAwayNoteOf({ ...card, refused: 3 })).not.toBeNull();
  });
});

describe("aeAwayNoteTitle", () => {
  it("counts done apart from refused, and leaves out zero refused", () => {
    expect(aeAwayNoteTitle(aeAwayNoteOf(card)!)).toBe("While you were away: 2 done, 1 refused");
    expect(aeAwayNoteTitle(aeAwayNoteOf({ ...card, refused: 0 })!)).toBe(
      "While you were away: 3 done",
    );
  });
});
