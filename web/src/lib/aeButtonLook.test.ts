import { describe, expect, it } from "vitest";
import { AE_BADGE_ON_FILL } from "./aeButtonLook";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const pick = (re: RegExp) => AE_BADGE_ON_FILL.match(re)?.[1];

describe("the Recommended badge on a filled tile", () => {
  // An opaque chip reads the same on every palette's primary fill (violet, Dracula, nord...).
  it.each([
    ["light", /(?:^| )bg-\[(#[0-9a-f]{6})\]/i, /(?:^| )text-\[(#[0-9a-f]{6})\]/i],
    ["dark", /dark:bg-\[(#[0-9a-f]{6})\]/i, /dark:text-\[(#[0-9a-f]{6})\]/i],
  ])("has an opaque %s chip whose label passes 4.5:1", (_mode, bg, text) => {
    const back = pick(bg);
    const fore = pick(text);
    expect(back).toBeTruthy();
    expect(fore).toBeTruthy();
    expect(ratio(back!, fore!)).toBeGreaterThanOrEqual(4.5);
  });
});
