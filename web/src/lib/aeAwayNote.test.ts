import { describe, expect, it } from "vitest";
import { aeAwayNoteOf, aeAwayNoteTitle } from "./aeAwayNote";

const card = {
  v: 1,
  kind: "away",
  at: "08:00",
  total: 3,
  done: 2,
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
      done: 2,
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
    expect(aeAwayNoteOf({ ...card, refused: 2 })).toBeNull(); // done + refused past total
    expect(aeAwayNoteOf({ ...card, refused: "1" })).toBeNull();
    expect(aeAwayNoteOf({ ...card, done: 0, refused: 3 })).not.toBeNull();
  });
  it("refuses a missing, fractional, negative or too large done count", () => {
    const { done: _drop, ...noDone } = card;
    expect(aeAwayNoteOf(noDone)).toBeNull();
    expect(aeAwayNoteOf({ ...card, done: 0.5 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, done: -1 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, done: 3 })).toBeNull();
    expect(aeAwayNoteOf({ ...card, done: "2" })).toBeNull();
  });
  it("reads the server's card for a window with a failed merge and a start with no result", () => {
    // The exact shape master_mode.summary_card writes for that window.
    const server = {
      v: 1,
      kind: "away",
      at: "08:00",
      total: 3,
      done: 1,
      refused: 0,
      rows: [
        { action: "merge", target: "https://github.com/o/r/pull/1", result: "merged" },
        { action: "merge", target: "https://github.com/o/r/pull/2", result: "failed" },
        {
          action: "merge started",
          target: "https://github.com/o/r/pull/3",
          result: "started, no result",
        },
      ],
      more: 0,
    };
    const note = aeAwayNoteOf(server);
    expect(note).not.toBeNull();
    expect(aeAwayNoteTitle(note!)).toBe("While you were away: 1 done");
  });
});

describe("aeAwayNoteTitle", () => {
  it("counts done apart from refused, and leaves out zero refused", () => {
    expect(aeAwayNoteTitle(aeAwayNoteOf(card)!)).toBe("While you were away: 2 done, 1 refused");
    expect(aeAwayNoteTitle(aeAwayNoteOf({ ...card, refused: 0 })!)).toBe(
      "While you were away: 2 done",
    );
  });
});
