import { describe, expect, it } from "vitest";
import codePoints from "./aeReadingCodePoints.json";
import { aeSafeReading } from "./aeSafeReading";

// The same strings the server's test_question_shape.py runs (formatted_reading_problem).
describe("aeSafeReading", () => {
  it.each(codePoints.formattedRefused)("refuses %j", (text) => {
    expect(aeSafeReading(text)).toBe(false);
  });
  it.each(codePoints.formattedAllowed)("allows %j", (text) => {
    expect(aeSafeReading(text)).toBe(true);
  });
  it("allows nesting to four levels and refuses five", () => {
    expect(aeSafeReading("> > > > x")).toBe(true);
    expect(aeSafeReading("> > > > > x")).toBe(false);
    expect(aeSafeReading("- - - - - x")).toBe(false);
  });
  it("allows ten pipes and refuses eleven", () => {
    expect(aeSafeReading("|" + "a|".repeat(9))).toBe(true);
    expect(aeSafeReading("|" + "a|".repeat(10))).toBe(false);
  });
  it("is fast on 4,000 characters of pathological input", () => {
    for (const unit of ["|", "a|", "1. ", "* + ", "- ", "[ ] ", "> ", "&#1;", " "]) {
      const text = unit.repeat(4000).slice(0, 4000);
      const started = performance.now();
      aeSafeReading(text);
      expect(performance.now() - started).toBeLessThan(100);
    }
  });
});
