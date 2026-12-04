import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AeOptionTile, aeTileGridClass } from "./AeOptionTile";

afterEach(cleanup);

describe("AeOptionTile", () => {
  it("does not draw an unchecked recommended choice as selected", () => {
    render(<AeOptionTile type="radio" id="a" label="All five (Recommended)" />);
    const tile = screen.getByText("All five").closest("[data-recommended]")!;
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(false);
    expect(screen.getByText("Recommended")).toBeDefined();
    // The selected look is only ever conditional on a checked input.
    for (const selected of ["border-primary", "bg-primary/5", "ring-1", "ring-primary"]) {
      expect(tile.classList.contains(selected)).toBe(false);
      expect(tile.classList.contains(`has-checked:${selected}`)).toBe(true);
    }
  });
});

describe("AeOptionTile details", () => {
  const DETAILS =
    "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n\n[the log](https://example.com/log)";
  const tile = (extra: Partial<Parameters<typeof AeOptionTile>[0]> = {}) => {
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AeOptionTile
          type="radio"
          id="a"
          label="Rename"
          description="Rename it."
          details={DETAILS}
          onChange={onChange}
          {...extra}
        />
      </QueryClientProvider>,
    );
    return onChange;
  };

  it("has no button for a summary alone", () => {
    tile({ details: undefined });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Rename it.")).toBeDefined();
  });

  it("opens and closes the details without picking the choice", () => {
    const onChange = tile();
    const button = screen.getByRole("button", { name: "Details for Rename" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.closest("label")).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const panel = screen.getByTestId("ask-user-question-option-details");
    expect(button.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.closest("label")).toBeNull();
    expect(panel.querySelector("table")).not.toBeNull();
    // The same labelling the Read first reading gets, so a narrow tile draws cells with labels.
    const labels = Array.from(panel.querySelectorAll("tbody td"), (td) =>
      td.getAttribute("data-ae-label"),
    );
    expect(labels).toEqual(["a", "b", "c"]);
    fireEvent.click(panel.querySelector("a")!);
    fireEvent.click(panel);
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(screen.queryByTestId("ask-user-question-option-details")).toBeNull();
  });

  it("names the panel by a generated id even when the input id has spaces and parentheses", () => {
    tile({ id: "Which fix? (now)-Rename (Recommended)" });
    const button = screen.getByRole("button", { name: /^Details for/ });
    fireEvent.click(button);
    const tokens = button.getAttribute("aria-controls")!.split(/\s+/);
    expect(tokens).toHaveLength(1);
    for (const token of tokens) {
      expect(document.getElementById(token)).toBe(
        screen.getByTestId("ask-user-question-option-details"),
      );
    }
  });

  it("describes the input by the summary line only", () => {
    tile();
    const described = screen.getByRole("radio").getAttribute("aria-describedby")!;
    expect(document.getElementById(described)?.textContent).toBe("Rename it.");
    cleanup();
    tile({ description: undefined });
    expect(screen.getByRole("radio").hasAttribute("aria-describedby")).toBe(false);
  });

  it("leaves the details shut on a pick, and opens them only from the Details button", () => {
    tile();
    fireEvent.click(screen.getByRole("radio"));
    const toggle = screen.getByRole("button", { name: /details/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("ask-user-question-option-details")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByTestId("ask-user-question-option-details")).not.toBeNull();
  });

  it("leaves the details shut on a pick that is not asked to open them", () => {
    tile({ type: "checkbox" });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.queryByTestId("ask-user-question-option-details")).toBeNull();
  });

  it("keeps details the person opened when the choice is picked", () => {
    tile();
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("radio"));
    expect(screen.queryByTestId("ask-user-question-option-details")).not.toBeNull();
  });
});

const TWO = "@md/askq:grid-cols-2";
const AUTO_ROWS = "@md/askq:auto-rows-fr @md/askq:has-[[aria-expanded=true]]:auto-rows-auto";
const THREE = "@xl/askq:grid-cols-3";

describe("aeTileGridClass", () => {
  it.each([
    [1, []],
    [2, [TWO]],
    [3, [THREE]],
    [4, [TWO]],
    [5, [TWO]],
    [6, [TWO, THREE]],
    [7, [TWO]],
  ])("lays out %i choices", (count, columns) => {
    expect(aeTileGridClass(count)).toBe(
      ["grid grid-cols-1 gap-2", AUTO_ROWS, ...columns].join(" "),
    );
  });
});

describe("aeTileGridClass heights", () => {
  it("never aligns tiles to the start, so the tiles of a row end at one height", () => {
    expect(aeTileGridClass(2)).not.toContain("items-start");
  });
});

describe("AeOptionTile bottom row", () => {
  const rowOf = (el: HTMLElement) => el.parentElement!;
  it("puts the Recommended tag and the Details button in one row after the summary", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AeOptionTile
          type="radio"
          id="a"
          label="Rename (Recommended)"
          description="Do it."
          details="More."
        />
      </QueryClientProvider>,
    );
    const button = screen.getByTestId("ask-user-question-option-details-toggle");
    const tag = screen.getByText("Recommended");
    expect(rowOf(button)).toBe(rowOf(tag));
    expect(button.className).not.toContain("absolute");
    const summary = screen.getByText("Do it.");
    expect(summary.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The tag is read once, in the name, not again in the description.
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Recommended Do it.");
    expect(screen.getByRole("radio")).toHaveAccessibleDescription("Do it.");
  });

  it("keeps the exact accessible name of a choice with and without a tag or summary", () => {
    const { rerender } = render(<AeOptionTile type="radio" id="a" label="Rename (Recommended)" />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Recommended");
    rerender(<AeOptionTile type="radio" id="a" label="Rename" description="Do it." />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Do it.");
    rerender(<AeOptionTile type="radio" id="a" label="Rename" />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename");
  });

  it("picks the choice on a click on the tag or the empty part of the row, never on Details", () => {
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AeOptionTile
          type="radio"
          id="a"
          label="Rename (Recommended)"
          details="More."
          onChange={onChange}
        />
      </QueryClientProvider>,
    );
    const button = screen.getByTestId("ask-user-question-option-details-toggle");
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Recommended"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(true);
    cleanup();
    onChange.mockClear();
    render(<AeOptionTile type="radio" id="b" label="Hold" details="More." onChange={onChange} />);
    fireEvent.click(screen.getByTestId("ask-user-question-option-details-toggle").parentElement!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("draws a bottom row with the tag only for a tag and no details", () => {
    render(<AeOptionTile type="radio" id="a" label="Rename (Recommended)" />);
    expect(screen.getByText("Recommended").parentElement!.querySelector("button")).toBeNull();
  });

  it("draws no bottom row for a tile with neither a tag nor details", () => {
    const { container } = render(
      <AeOptionTile type="radio" id="a" label="Rename" description="Do it." />,
    );
    expect(container.querySelector("label")!.nextElementSibling).toBeNull();
  });
});

describe("AeOptionTile Send button", () => {
  it("shows Send only while checked and given onSend, and presses it once", () => {
    const onSend = vi.fn();
    const { rerender } = render(
      <AeOptionTile
        type="radio"
        id="a"
        label="Rename (Recommended)"
        checked={false}
        onChange={vi.fn()}
        onSend={onSend}
      />,
    );
    expect(screen.queryByTestId("ask-user-question-send")).toBeNull();
    rerender(
      <AeOptionTile
        type="radio"
        id="a"
        label="Rename (Recommended)"
        checked
        onChange={vi.fn()}
        onSend={onSend}
      />,
    );
    const send = screen.getByTestId("ask-user-question-send");
    expect(send.getAttribute("aria-label")).toBe("Send this answer: Rename");
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("draws no Send button without onSend, checked or not", () => {
    render(<AeOptionTile type="radio" id="a" label="Rename" checked onChange={vi.fn()} />);
    expect(screen.queryByTestId("ask-user-question-send")).toBeNull();
  });
});

describe("AeOptionTile key hint", () => {
  it("renders no footer row for a key hint alone, and the grid gives every row one height", () => {
    render(<AeOptionTile type="radio" id="k" label="Plain" description="One line" keyHint={2} />);
    const tile = screen.getByRole("radio").closest("[data-recommended]")!;
    // Only the label and the corner chip are children of the tile: no footer div.
    expect(Array.from(tile.children).map((c) => c.tagName)).toEqual(["LABEL", "KBD"]);
    expect(aeTileGridClass(4)).toContain("@md/askq:auto-rows-fr");
    expect(tile.classList.contains("relative")).toBe(true);
    expect(tile.querySelector("kbd")!.classList.contains("pointer-events-none")).toBe(true);
  });
});
