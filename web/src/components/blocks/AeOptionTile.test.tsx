import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AeOptionTile, aeTileGridClass } from "./AeOptionTile";

afterEach(cleanup);

describe("AeOptionTile", () => {
  it("does not draw an unchecked recommended choice as selected", () => {
    render(<AeOptionTile type="radio" id="a" label="All five (Recommended)" />);
    const tile = screen.getByText("All five").closest("label")!;
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(false);
    expect(screen.getByText("Recommended")).toBeDefined();
    // The selected look is only ever conditional on a checked input.
    for (const selected of ["border-primary", "bg-primary/5", "ring-1", "ring-primary"]) {
      expect(tile.classList.contains(selected)).toBe(false);
      expect(tile.classList.contains(`has-checked:${selected}`)).toBe(true);
    }
  });
});

const TWO = "@md/askq:grid-cols-2";
const THREE = "@xl/askq:grid-cols-3";

describe("aeTileGridClass", () => {
  it.each([
    [1, []],
    [2, [TWO]],
    [3, [THREE]],
    [4, [TWO]],
    [5, [TWO]],
    [6, [TWO, THREE]],
  ])("lays out %i choices", (count, columns) => {
    expect(aeTileGridClass(count)).toBe(["grid grid-cols-1 gap-2", ...columns].join(" "));
  });
});
