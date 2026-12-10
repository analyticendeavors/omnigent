import { describe, expect, it } from "vitest";
import { aePinFits } from "./aePinRoom";

describe("aePinFits", () => {
  it("pins while the scroll area is at least twice the row", () => {
    expect(aePinFits(null, 60)).toBe(true);
    expect(aePinFits(400, 60)).toBe(true);
    expect(aePinFits(120, 60)).toBe(true);
    expect(aePinFits(119, 60)).toBe(false);
    expect(aePinFits(96, 60)).toBe(false);
    expect(aePinFits(96, 0)).toBe(true);
  });
});
