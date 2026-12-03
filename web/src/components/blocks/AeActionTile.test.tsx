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

  it("with tagBelow puts the tag under the summary and keeps the name", () => {
    render(
      <AeActionTile
        index={1}
        label="Ship it (Recommended)"
        description="Now."
        tagBelow
        onClick={vi.fn()}
      />,
    );
    const summary = screen.getByText("Now.");
    const tag = screen.getByText("Recommended");
    expect(summary.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Ship it").textContent).toBe("Ship it");
  });

  it("draws a plain label whole, with its description announced", () => {
    render(
      <AeActionTile
        index={1}
        plainLabel
        label="Approve & don't ask again for a.com (recommended)"
        title="Approve & don't ask again for a.com (recommended)"
        description="Won't ask again for any call."
        onClick={() => undefined}
      />,
    );
    const tile = screen.getByRole("button");
    expect(tile.getAttribute("data-recommended")).toBe("false");
    expect(tile.textContent).toContain("a.com (recommended)");
    expect(screen.queryByText("Recommended")).toBeNull();
    expect(tile).toHaveAccessibleDescription("Won't ask again for any call.");
    expect(tile).toHaveAccessibleName("Approve & don't ask again for a.com (recommended)");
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

describe("AeActionTile key hint", () => {
  it("puts a key hint alone in the tile's corner with no bottom row", () => {
    render(
      <AeActionTile index={1} label="Plain" description="One line" keyHint={1} onClick={vi.fn()} />,
    );
    const tile = screen.getByRole("button");
    expect(tile.classList.contains("relative")).toBe(true);
    const chip = tile.querySelector("kbd")!;
    expect(chip.classList.contains("pointer-events-none")).toBe(true);
    expect(chip.parentElement).toBe(tile);
    // Only the text column and the corner chip: no bottom row inside the text column.
    expect(tile.children).toHaveLength(2);
    expect(tile.firstElementChild!.children).toHaveLength(2);
  });

  it("uses the tight padding, not the base tile padding", () => {
    render(<AeActionTile index={1} label="Ship it" onClick={vi.fn()} />);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("py-1.5");
    expect(cls).toContain("px-2.5");
    expect(cls).not.toContain("py-2.5");
    expect(cls).not.toContain("px-3");
  });
});
