import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AeActionTile } from "./AeActionTile";

describe("AeActionTile", () => {
  it("is a 44px button that shows the Recommended tag, not the suffix, and sends its click", () => {
    const onClick = vi.fn();
    render(
      <AeActionTile index={2} label="Ship it (Recommended)" description="Now." onClick={onClick} />,
    );
    const tile = screen.getByRole("button");
    expect(tile.getAttribute("type")).toBe("button");
    expect(tile.getAttribute("data-ae-choice-index")).toBe("2");
    expect(tile.className).toContain("min-h-11");
    expect(tile.textContent).toContain("Ship it");
    expect(tile.textContent).not.toContain("(Recommended)");
    expect(screen.getByText("Recommended")).toBeDefined();
    expect(screen.getByText("Now.")).toBeDefined();
    fireEvent.click(tile);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("does not click while disabled", () => {
    const onClick = vi.fn();
    render(<AeActionTile index={1} label="A" disabled onClick={onClick} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("AeActionTile accessible name", () => {
  it("is the full label when one is given, else the visible text", () => {
    render(
      <>
        <AeActionTile
          index={1}
          label="Long label (Recommended)"
          title="Long label"
          onClick={vi.fn()}
        />
        <AeActionTile index={2} label="Plain" onClick={vi.fn()} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Long label" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Plain" })).toBeDefined();
  });
});
