import { describe, expect, it } from "vitest";
import { aeAwayNoteOf } from "./aeAwayNote";

const card = {
  v: 1,
  kind: "away",
  at: "08:00",
  total: 2,
  rows: [
    { action: "merge", target: "https://github.com/o/r/pull/1", result: "merged" },
    { action: "steer resume", target: "s1", result: "done" },
  ],
  more: 0,
};

describe("aeAwayNoteOf", () => {
  it("reads the card the server writes", () => {
    expect(aeAwayNoteOf(card)).toEqual({
      kind: "away",
      at: "08:00",
      total: 2,
      rows: card.rows,
      more: 0,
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
});
