import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AeReadFirst } from "./AeReadFirst";

afterEach(cleanup);

const TABLE = "| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |";

describe("AeReadFirst outside a question (2026-12-01)", () => {
  it("keeps the capped, focusable box and the shared table for plan and choice cards", () => {
    render(<AeReadFirst reading={TABLE} tall label="Plan" />);
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.className).toContain("max-h-[min(65vh,40rem)]");
    expect(box.className).toContain("overflow-auto");
    expect(box.className).not.toContain("ae-read-first");
    expect(box.getAttribute("tabindex")).toBe("0");
    expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
  });

  it("flows a question's reading with no cap and no table toolbar", () => {
    render(<AeReadFirst reading={TABLE} question />);
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.className).toContain("ae-read-first");
    expect(box.className).not.toMatch(/max-h|overflow-auto/);
    expect(box.querySelector('[title="View fullscreen"]')).toBeNull();
  });
});
