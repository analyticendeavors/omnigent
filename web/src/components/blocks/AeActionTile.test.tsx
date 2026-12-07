import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("puts the Recommended pill on the title line after the name, with no footer row", () => {
    render(
      <AeActionTile index={1} label="Ship it (Recommended)" description="Now." onClick={vi.fn()} />,
    );
    const name = screen.getByText("Ship it");
    const tag = screen.getByText("Recommended");
    const titleLine = name.parentElement!;
    expect(titleLine.contains(tag)).toBe(true);
    expect(name.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Now.").parentElement!.children).toHaveLength(2);
    expect(titleLine.parentElement!.children).toHaveLength(2);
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

  it("centres a label-only tile's text in its 44px minimum, and keeps a described tile top-aligned (2026-12-06)", () => {
    const { unmount } = render(<AeActionTile index={1} label="Send it" onClick={vi.fn()} />);
    const bare = screen.getByRole("button").className.split(" ");
    expect(bare).toContain("items-center");
    expect(bare).not.toContain("items-start");
    unmount();
    render(
      <AeActionTile index={1} label="Send it" description="Posts the note." onClick={vi.fn()} />,
    );
    const described = screen.getByRole("button").className.split(" ");
    expect(described).toContain("items-start");
    expect(described).not.toContain("items-center");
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
  it("draws no chip for a key hint but announces the key", () => {
    render(
      <AeActionTile index={1} label="Plain" description="One line" keyHint={1} onClick={vi.fn()} />,
    );
    const tile = screen.getByRole("button");
    expect(tile.querySelector("kbd")).toBeNull();
    expect(tile.getAttribute("aria-keyshortcuts")).toBe("1");
    // Only the text column: no bottom row inside it.
    expect(tile.children).toHaveLength(1);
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

describe("AeActionTile long description", () => {
  const LONG = "word ".repeat(80).trim();
  const size = (scroll: number, client: number) => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
  };
  afterEach(() => vi.restoreAllMocks());

  it("clamps to two lines and offers Details, a sibling of the send button, when cut", () => {
    size(120, 40);
    const onClick = vi.fn();
    render(
      <AeActionTile
        index={1}
        label="Ship it"
        ariaLabel="Ship it"
        description={LONG}
        onClick={onClick}
      />,
    );
    const desc = screen.getByText(LONG);
    expect(desc.className).toContain("line-clamp-2");
    const toggle = screen.getByTestId("ask-user-question-option-details-toggle");
    const send = screen.getByRole("button", { name: "Ship it" });
    expect(send.contains(toggle)).toBe(false);
    expect(toggle.getAttribute("aria-controls")).toBe(desc.id);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // A bare chevron in the bottom-right corner, beside the clamped text's own ellipsis.
    expect(toggle.className).toContain("bottom-0");
    expect(toggle.textContent).toBe("");
    expect(desc.className).toContain("min-h-[38px]");
    expect(toggle.className).toContain("min-h-11");
    fireEvent.click(toggle);
    expect(onClick).not.toHaveBeenCalled();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(desc.className).not.toContain("line-clamp-2");
    fireEvent.click(toggle);
    expect(desc.className).toContain("line-clamp-2");
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(send);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("offers no Details when the text fits", () => {
    size(40, 40);
    render(<AeActionTile index={1} label="Ship it" description="Short." onClick={vi.fn()} />);
    expect(screen.queryByTestId("ask-user-question-option-details-toggle")).toBeNull();
  });
});

describe("AeActionTile fonts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("measures again once document.fonts.ready resolves, not after unmount", async () => {
    let ready!: () => void;
    const fonts = {
      ready: new Promise<void>((r) => {
        ready = r;
      }),
    };
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    let scroll = 40;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => scroll);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
    const { unmount } = render(
      <AeActionTile index={1} label="Ship it" description="Text." onClick={vi.fn()} />,
    );
    expect(screen.queryByTestId("ask-user-question-option-details-toggle")).toBeNull();
    scroll = 120;
    ready();
    await waitFor(() =>
      expect(screen.getByTestId("ask-user-question-option-details-toggle")).toBeDefined(),
    );
    unmount();
    Reflect.deleteProperty(document, "fonts");
  });
});
