import { describe, expect, it } from "vitest";
import { aeOptionLabel, aeSplitReading } from "./aeReadFirst";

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
