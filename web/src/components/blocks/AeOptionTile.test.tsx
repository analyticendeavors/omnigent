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
const ROWS_MD = "@md/askq:auto-rows-fr @md/askq:has-[[aria-expanded=true]]:auto-rows-auto";
const ROWS_XL = "@xl/askq:auto-rows-fr @xl/askq:has-[[aria-expanded=true]]:auto-rows-auto";
const THREE = "@xl/askq:grid-cols-3";

describe("aeTileGridClass", () => {
  it.each([
    [1, [], []],
    [2, [ROWS_MD], [TWO]],
    [3, [ROWS_XL], [THREE]],
    [4, [ROWS_MD], [TWO]],
    [5, [ROWS_MD], [TWO]],
    [6, [ROWS_MD], [TWO, THREE]],
    [7, [ROWS_MD], [TWO]],
  ])("lays out %i choices", (count, rows, columns) => {
    expect(aeTileGridClass(count)).toBe(
      ["grid grid-cols-1 gap-2 has-[[aria-expanded=true]]:items-start", ...rows, ...columns].join(
        " ",
      ),
    );
  });
});

describe("aeTileGridClass heights", () => {
  it("aligns tiles to the start only while one is open, so closed rows end at one height", () => {
    expect(aeTileGridClass(2).split(" ")).not.toContain("items-start");
    expect(aeTileGridClass(2).split(" ")).toContain("has-[[aria-expanded=true]]:items-start");
  });
});

describe("AeOptionTile top area", () => {
  const wrap = (ui: React.ReactElement) =>
    render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

  it("has no stretch class: a stacked tile is only as tall as its text", () => {
    wrap(<AeOptionTile type="radio" id="a" label="Rename" description="Do it." />);
    const tile = screen.getByRole("radio").closest("[data-recommended]")!;
    expect(tile.classList.contains("h-full")).toBe(false);
    expect(tile.className).not.toMatch(/\bh-full\b|\bself-stretch\b/);
    // One column never gets equal row heights.
    expect(aeTileGridClass(1)).not.toContain("auto-rows-fr");
    expect(aeTileGridClass(3)).not.toContain("@md/askq:auto-rows-fr");
  });

  it("puts the Recommended pill on the title line, after the label", () => {
    wrap(<AeOptionTile type="radio" id="a" label="Rename (Recommended)" description="Do it." />);
    const title = screen.getByTestId("ask-user-question-option-title");
    const pill = screen.getByText("Recommended");
    expect(pill.parentElement).toBe(title);
    expect(screen.getByText("Rename").parentElement).toBe(title);
    expect(
      screen.getByText("Rename").compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(title.contains(screen.getByText("Do it."))).toBe(false);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Recommended Do it.");
    expect(screen.getByRole("radio")).toHaveAccessibleDescription("Do it.");
  });

  it("renders the toggle as a corner chevron, outside the label, and never picks on it", () => {
    const onChange = vi.fn();
    wrap(
      <AeOptionTile
        type="radio"
        id="a"
        label="Rename (Recommended)"
        description="Do it."
        details="More."
        keyHint={1}
        onChange={onChange}
      />,
    );
    const button = screen.getByTestId("ask-user-question-option-details-toggle");
    const tile = screen.getByRole("radio").closest("[data-recommended]")!;
    const label = screen.getByRole("radio").closest("label")!;
    expect(button.parentElement).toBe(label.parentElement);
    expect(button.closest("label")).toBeNull();
    expect(button.className).toContain("absolute");
    expect(button.className).toContain("bottom-0");
    expect(button.className).toContain("min-h-11");
    // No word on it: a chevron, and an ellipsis because the summary shows none of its own.
    expect(button.textContent).toBe("…");
    // A one-line summary still holds the 44px corner below the title (34px plus 10px padding).
    expect(screen.getByText("Do it.").className).toContain("min-h-[34px]");
    expect(button.querySelector("svg")).not.toBeNull();
    // The title keeps the full width: no room held for a toggle or a chip.
    expect(screen.getByTestId("ask-user-question-option-title").className).not.toMatch(/pr-/);
    expect(button.className).toContain("focus-visible:ring-2");
    expect(button.className).not.toMatch(/(^|\s)focus:/);
    // No number chip, and nothing beside the label but the toggle: no row of its own.
    expect(tile.querySelector("kbd")).toBeNull();
    expect(Array.from(label.parentElement!.children).map((c) => c.tagName)).toEqual([
      "LABEL",
      "BUTTON",
    ]);
    fireEvent.click(button);
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(false);
    fireEvent.click(screen.getByText("Do it."));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps the exact accessible name of a choice with and without a tag or summary", () => {
    const { rerender } = render(<AeOptionTile type="radio" id="a" label="Rename (Recommended)" />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Recommended");
    rerender(<AeOptionTile type="radio" id="a" label="Rename" description="Do it." />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename Do it.");
    rerender(<AeOptionTile type="radio" id="a" label="Rename" />);
    expect(screen.getByRole("radio")).toHaveAccessibleName("Rename");
  });

  it("draws no extra row for a tile with neither a tag nor details", () => {
    const { container } = render(
      <AeOptionTile type="radio" id="a" label="Rename" description="Do it." />,
    );
    expect(container.querySelector("label")!.nextElementSibling).toBeNull();
    expect(container.querySelector("label")!.parentElement!.nextElementSibling).toBeNull();
  });
});

describe("AeOptionTile long summary", () => {
  const LONG = "word ".repeat(80).trim();
  const size = (scroll: number, client: number) => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
  };
  afterEach(() => vi.restoreAllMocks());

  it("clamps to two lines and offers Details when the text is cut", () => {
    size(80, 40);
    render(<AeOptionTile type="radio" id="a" label="Rename" description={LONG} />);
    const summary = screen.getByText(LONG);
    expect(summary.className).toContain("line-clamp-2");
    const toggle = screen.getByTestId("ask-user-question-option-details-toggle");
    // The 44px box sits in the bottom-right corner, beside the clamped text's own ellipsis.
    expect(toggle.className).toContain("bottom-0");
    expect(toggle.className).toContain("min-h-11");
    expect(toggle.textContent).toBe("");
    expect(summary.className).toContain("pr-8");
    expect(toggle.getAttribute("aria-controls")).toBe(summary.id);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(summary.className).not.toContain("line-clamp-2");
    expect(screen.getByRole<HTMLInputElement>("radio").checked).toBe(false);
    // Still offered while open, so it can be closed again.
    fireEvent.click(toggle);
    expect(summary.className).toContain("line-clamp-2");
  });

  it("offers no Details when the text fits", () => {
    size(40, 40);
    render(<AeOptionTile type="radio" id="a" label="Rename" description="Short one." />);
    expect(screen.queryByTestId("ask-user-question-option-details-toggle")).toBeNull();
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
  it("draws no chip for a key hint but announces the key, and the grid gives side-by-side rows one height", () => {
    render(<AeOptionTile type="radio" id="k" label="Plain" description="One line" keyHint={2} />);
    const tile = screen.getByRole("radio").closest("[data-recommended]")!;
    expect(tile.querySelector("kbd")).toBeNull();
    expect(screen.getByRole("radio").getAttribute("aria-keyshortcuts")).toBe("2");
    expect(aeTileGridClass(4)).toContain("@md/askq:auto-rows-fr");
  });
});
