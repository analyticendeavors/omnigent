import { describe, expect, it } from "vitest";
import { aeOptionLabel, aeSplitDescription, aeSplitReading } from "./aeReadFirst";

// The same table as `ae_omni_policies/tests/test_question_shape.py`. `null` = input unchanged.
const TABLE: [string, string, string | null][] = [
  ["Which library?", "", null],
  [
    "Five changes:\n\n| a | b |\n\nQuestion: Which should apply?",
    "Five changes:\n\n| a | b |",
    "Which should apply?",
  ],
  ["Question: Deploy now?", "", "Deploy now?"],
  [
    "Notes\nQuestion: old?\nMore notes\nQuestion: new?",
    "Notes\nQuestion: old?\nMore notes",
    "new?",
  ],
  ["R\nQuestion: Deploy\nnow?", "R", "Deploy now?"],
  ["Reading\nQuestion:", "", null],
  ["Reading\nquestion: x?", "", null],
  ["Reading\n  Question: x?", "Reading", "x?"],
  ["The Question: is this one?", "", null],
  ["R\r\nQuestion: x?", "R", "x?"],
  // Characters outside the splitters' whitespace set stay as they are.
  ["R\nQuestion: a\u001fb", "R", "a\u001fb"],
  ["R\nQuestion: a\u0085b", "R", "a\u0085b"],
  ["R\nQuestion:\ufeff", "R", "\ufeff"],
  ["R\nQuestion: a\u00a0b", "R", "a\u00a0b"],
  ["R\n\tQuestion:  a \t b ", "R", "a b"],
  ["\u001c\n \t\f\v\nQuestion: x?", "\u001c", "x?"],
];

describe("aeSplitReading", () => {
  it.each(TABLE)("splits %j", (input, reading, question) => {
    expect(aeSplitReading(input)).toEqual({ reading, question: question ?? input });
  });
});

describe("aeOptionLabel", () => {
  it("takes off a trailing (Recommended) in any letter case", () => {
    expect(aeOptionLabel("All five (Recommended)")).toEqual({
      text: "All five",
      recommended: true,
    });
    expect(aeOptionLabel("Ship it (RECOMMENDED) ")).toEqual({
      text: "Ship it",
      recommended: true,
    });
  });

  it("leaves every other label alone", () => {
    for (const label of ["Plain", "(Recommended) first", "(Recommended)"]) {
      expect(aeOptionLabel(label)).toEqual({ text: label, recommended: false });
    }
  });
});

// The same table as `test_question_shape.py`: [input, summary, details].
const DESCRIPTIONS: [string, string, string][] = [
  ["Rename the column.", "Rename the column.", ""],
  ["", "", ""],
  ["Summary\nDetails here", "Summary", "Details here"],
  ["Summary\n\nDetails\n\n- a\n- b\n\n", "Summary", "Details\n\n- a\n- b"],
  ["Summary\n", "Summary", ""],
  ["Summary\n \t\n", "Summary", ""],
  ["\n\nSummary\nDetails", "Summary", "Details"],
  ["Summary  \r\n\r\nDetails", "Summary", "Details"],
  ["  Summary \n  indented code", "Summary", "  indented code"],
  ["\n \n", "", ""],
  ["S\u00a0x\nD", "S\u00a0x", "D"],
  ["\u001c\nD", "\u001c", "D"],
];

describe("aeSplitDescription", () => {
  it.each(DESCRIPTIONS)("splits %j", (input, summary, details) => {
    expect(aeSplitDescription(input)).toEqual({ summary, details });
  });
});

describe("aeSplitDescription on large input", () => {
  it("splits 200,000 blank lines and a long space run in linear time", () => {
    const blanks = "\n".repeat(200_000);
    const start = performance.now();
    expect(aeSplitDescription(`Summary${blanks}Details`)).toEqual({
      summary: "Summary",
      details: "Details",
    });
    expect(aeSplitDescription(`${blanks}Summary${blanks}Details${blanks}`).summary).toBe("Summary");
    expect(aeSplitDescription(`a${" ".repeat(100_000)}b\nD`).summary.length).toBe(100_002);
    expect(aeSplitReading(`R${blanks}Question: x?`)).toEqual({ reading: "R", question: "x?" });
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
