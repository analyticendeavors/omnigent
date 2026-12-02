import { describe, expect, it } from "vitest";
import { aeReadingFold } from "./aeReadingFold";

const LINE = 25.6; // 16 px text at 1.6 line height
const base = { firstBlockHeight: 100, lineHeight: LINE, viewHeight: 600 };

describe("aeReadingFold (2026-12-02)", () => {
  it("holds the first block between 4 and 8 lines", () => {
    expect(aeReadingFold({ ...base, fullHeight: 900, firstBlockHeight: 30 })).toBeCloseTo(4 * LINE);
    expect(aeReadingFold({ ...base, fullHeight: 900, firstBlockHeight: 150 })).toBe(150);
    expect(aeReadingFold({ ...base, fullHeight: 900, firstBlockHeight: 400 })).toBeCloseTo(
      8 * LINE,
    );
  });

  it("folds on a phone view (600 px) only above 40% of it", () => {
    expect(aeReadingFold({ ...base, fullHeight: 240 })).toBe("open");
    expect(aeReadingFold({ ...base, fullHeight: 241 })).toBe(
      aeReadingFold({ ...base, fullHeight: 900 }),
    );
    expect(typeof aeReadingFold({ ...base, fullHeight: 300 })).toBe("number");
  });

  it("uses a higher bar on a desktop view (800 px)", () => {
    const desk = { ...base, viewHeight: 800 };
    expect(aeReadingFold({ ...desk, fullHeight: 300 })).toBe("open");
    expect(typeof aeReadingFold({ ...desk, fullHeight: 321 })).toBe("number");
  });

  it("stays open when fewer than 3 lines would hide", () => {
    const fold = 4 * LINE;
    const small = { ...base, viewHeight: 100, firstBlockHeight: 10 };
    expect(aeReadingFold({ ...small, fullHeight: fold + 2.9 * LINE })).toBe("open");
    expect(aeReadingFold({ ...small, fullHeight: fold + 3.1 * LINE })).toBe(fold);
  });

  it("answers open for every bad input", () => {
    const ok = { ...base, fullHeight: 900 };
    for (const key of ["fullHeight", "firstBlockHeight", "lineHeight", "viewHeight"] as const) {
      for (const bad of [
        0,
        -5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        undefined as unknown as number,
      ]) {
        expect(aeReadingFold({ ...ok, [key]: bad })).toBe("open");
      }
    }
  });
});
