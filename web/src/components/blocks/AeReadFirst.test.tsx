import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AeReadFirst } from "./AeReadFirst";
import * as fold from "@/lib/aeReadingFold";

vi.mock("@/lib/aeReadingFold", async (importOriginal) => {
  const real = await importOriginal<typeof fold>();
  return { ...real, aeReadingFold: vi.fn(real.aeReadingFold) };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

describe("the jump pill follows geometry (2026-12-02)", () => {
  const JUMP = "ask-user-question-jump";
  const rects = { target: 1500, scrollerBottom: 800 };
  let ros: { observed: Element[]; disconnected: boolean; cb: () => void }[] = [];
  let frames: (() => void)[] = [];
  let scroller: HTMLElement;

  // Geometry is stubbed before render, so the mount measurement sees it.
  function setup({ scrollable = true } = {}) {
    rects.target = 1500;
    rects.scrollerBottom = 800;
    ros = [];
    frames = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        rec: (typeof ros)[number];
        constructor(cb: () => void) {
          this.rec = { observed: [], disconnected: false, cb };
          ros.push(this.rec);
        }
        observe(el: Element) {
          this.rec.observed.push(el);
        }
        disconnect() {
          this.rec.disconnected = true;
        }
      },
    );
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.getAttribute("data-testid") === "target") return { top: rects.target } as DOMRect;
      if (this === scroller) return { bottom: rects.scrollerBottom } as DOMRect;
      return { top: 0, bottom: 0 } as DOMRect;
    });
    scroller = document.createElement("div");
    if (scrollable) scroller.style.overflowY = "auto";
    document.body.appendChild(scroller);
    const view = render(
      <>
        <AeReadFirst reading="read me" question />
        <div data-testid="target" />
      </>,
      { container: scroller.appendChild(document.createElement("div")) },
    );
    return view;
  }
  const flush = () => act(() => frames.splice(0).forEach((cb) => cb()));
  const scrollScroller = () => {
    act(() => scroller.dispatchEvent(new Event("scroll")));
    flush();
  };
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    scroller?.remove();
  });

  it("measures on mount, with no event", () => {
    setup();
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    cleanup();
    rects.target = 300;
    render(
      <>
        <AeReadFirst reading="read me" question />
        <div data-testid="target" />
      </>,
      { container: scroller.appendChild(document.createElement("div")) },
    );
    expect(screen.queryByTestId(JUMP)).toBeNull();
  });

  it("hides after a scroll or a resize brings the question in, and shows when it leaves", () => {
    setup();
    rects.target = 300;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).toBeNull();
    rects.target = 1500;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    rects.target = 300;
    act(() => ros.forEach((r) => r.cb()));
    flush();
    expect(screen.queryByTestId(JUMP)).toBeNull();
  });

  it("hides the chat's Go to bottom arrow while the pill shows (2026-12-12)", () => {
    const css = readFileSync(resolve(__dirname, "AeReadFirst.css"), "utf8");
    const rule = /([^{}]*Go to bottom[^{}]*)\{\s*display:\s*none;?\s*\}/.exec(css);
    const selector = rule?.[1]?.replace(/\/\*[\s\S]*?\*\//g, "").trim() ?? "";
    expect(selector).not.toBe("");
    setup();
    // The chat pane as Transcript draws it: the scroller and the arrow inside [data-ae-main-chat].
    const chat = document.createElement("div");
    chat.setAttribute("data-ae-main-chat", "");
    document.body.appendChild(chat);
    chat.appendChild(scroller);
    const arrow = chat.appendChild(document.createElement("button"));
    arrow.setAttribute("aria-label", "Go to bottom");
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    expect(arrow.matches(selector)).toBe(true);
    rects.target = 300;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).toBeNull();
    expect(arrow.matches(selector)).toBe(false);
    chat.remove();
  });

  it("counts the faded last 32 px of the chat as below the view", () => {
    setup();
    rects.target = 790;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    rects.target = 760;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).toBeNull();
  });

  it("falls back to the window when no ancestor scrolls", () => {
    vi.stubGlobal("innerHeight", 700);
    setup({ scrollable: false });
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    rects.target = 100;
    act(() => window.dispatchEvent(new Event("scroll")));
    flush();
    expect(screen.queryByTestId(JUMP)).toBeNull();
  });

  it("binds to a scroller that becomes scrollable after mount", () => {
    setup({ scrollable: false });
    rects.target = 500;
    rects.scrollerBottom = 400;
    act(() => window.dispatchEvent(new Event("scroll")));
    flush();
    expect(screen.queryByTestId(JUMP)).toBeNull();
    const winRemoved = vi.spyOn(window, "removeEventListener");
    scroller.style.overflowY = "auto";
    act(() => window.dispatchEvent(new Event("scroll")));
    flush();
    expect(winRemoved.mock.calls.filter(([type]) => type === "scroll")).toHaveLength(1);
    expect(screen.queryByTestId(JUMP)).not.toBeNull();
    expect(ros.some((r) => r.observed.includes(scroller))).toBe(true);
    rects.target = 100;
    scrollScroller();
    expect(screen.queryByTestId(JUMP)).toBeNull();
  });

  it("stops walking the ancestors once a scroller is bound, and looks again if it leaves the document", () => {
    setup();
    const walked = vi.spyOn(window, "getComputedStyle");
    scrollScroller();
    scrollScroller();
    expect(walked).not.toHaveBeenCalled();
    scroller.remove();
    scrollScroller();
    expect(walked).toHaveBeenCalled();
  });

  it("removes its listeners and observers on unmount", () => {
    const view = setup();
    const removed = vi.spyOn(scroller, "removeEventListener");
    const winRemoved = vi.spyOn(window, "removeEventListener");
    act(() => scroller.dispatchEvent(new Event("scroll")));
    expect(frames.length).toBe(1);
    view.unmount();
    expect(removed).toHaveBeenCalledWith("scroll", expect.any(Function));
    expect(winRemoved).toHaveBeenCalledWith("scroll", expect.any(Function));
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(ros.every((r) => r.disconnected)).toBe(true);
    const errors = vi.spyOn(console, "error");
    scroller.dispatchEvent(new Event("scroll"));
    flush();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("a folded question reading (2026-12-02)", () => {
  const TOGGLE = "ask-user-question-reading-toggle";
  const LONG = "A first paragraph.\n\nMore text.\n\n[a link](https://example.com)";

  // jsdom has no layout: give the content a full height, the first block a height, a line
  // height, and the document a window height.
  function layout({ full = 900, block = 60, view = 600, top = 0 } = {}) {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(full);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      height: block,
      top,
      bottom: block,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.stubGlobal("innerHeight", view);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return new Proxy(style, {
        get: (t, k) => (k === "lineHeight" ? "25.6px" : Reflect.get(t, k)),
      });
    });
  }

  afterEach(() => vi.restoreAllMocks());

  it("starts folded with a Show the rest button, opens, and folds again", () => {
    layout();
    render(<AeReadFirst reading={LONG} question fold />);
    const toggle = screen.getByTestId(TOGGLE);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toBe("Show the rest");
    const content = screen.getByTestId("ask-user-question-reading").children[1] as HTMLElement;
    expect(content.style.maxHeight).toBe("102.4px");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Show less");
    expect(content.style.maxHeight).toBe("");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(content.style.maxHeight).toBe("102.4px");
  });

  it("opens when keyboard focus lands inside the clipped reading", () => {
    layout();
    render(<AeReadFirst reading={LONG} question fold />);
    const inside = (
      screen.getByTestId("ask-user-question-reading").children[1] as HTMLElement
    ).querySelector("a, button, p");
    expect(inside).not.toBeNull();
    fireEvent.focusIn(inside!);
    expect(screen.getByTestId(TOGGLE).getAttribute("aria-expanded")).toBe("true");
  });

  it("shows no button for a short reading", () => {
    layout({ full: 200 });
    render(<AeReadFirst reading={LONG} question fold />);
    expect(screen.queryByTestId(TOGGLE)).toBeNull();
    const content = screen.getByTestId("ask-user-question-reading").children[1] as HTMLElement;
    expect(content.style.maxHeight).toBe("");
    expect(content.className).not.toContain("ae-read-clipped");
  });

  it("never folds without the fold prop, whatever the heights", () => {
    layout({ full: 5000 });
    render(<AeReadFirst reading={LONG} question />);
    expect(screen.queryByTestId(TOGGLE)).toBeNull();
    const box = screen.getByTestId("ask-user-question-reading");
    const content = box.children[1] as HTMLElement;
    expect(content.getAttribute("style")).toBeNull();
    expect(content.className).toBe("min-w-0 text-ui text-foreground [overflow-wrap:anywhere]");
    expect(box.children.length).toBe(2);
  });

  it("decides once: a reading that grows later does not fold", () => {
    layout({ full: 200 });
    const view = render(<AeReadFirst reading={LONG} question fold />);
    layout({ full: 5000 });
    view.rerender(<AeReadFirst reading={LONG} question fold />);
    expect(screen.queryByTestId(TOGGLE)).toBeNull();
  });

  it("measures the first block, not an inline child, a list item or a table header (2026-12-02)", () => {
    // The wrapper, block and inline child all differ in height.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    vi.stubGlobal("innerHeight", 600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const h = this.matches("p, ul, [data-streamdown='table-wrapper']")
        ? 150
        : this.matches("span, li, th, td, tr, thead")
          ? 20
          : 10;
      return {
        height: h,
        top: 0,
        bottom: h,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el, pseudo) =>
        new Proxy(real(el, pseudo), {
          get: (t, k) => (k === "lineHeight" ? "25.6px" : Reflect.get(t, k)),
        }),
    );
    const readings = [
      "**Bold** start of one long paragraph",
      "- first item\n- second item",
      "| A | B |\n|---|---|\n| 1 | 2 |",
    ];
    for (const reading of readings) {
      const view = render(<AeReadFirst reading={reading} question fold />);
      const content = screen.getByTestId("ask-user-question-reading").children[1] as HTMLElement;
      expect(content.style.maxHeight).toBe("150px");
      view.unmount();
    }
  });

  it("decides once, even when StrictMode runs the effect twice and the heights change between", () => {
    const heights = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get");
    heights.mockReturnValueOnce(200).mockReturnValue(5000);
    layout({ full: 200 });
    heights.mockReturnValueOnce(200).mockReturnValue(5000);
    vi.mocked(fold.aeReadingFold).mockClear();
    const view = render(
      <StrictMode>
        <AeReadFirst reading={LONG} question fold />
      </StrictMode>,
    );
    view.rerender(
      <StrictMode>
        <AeReadFirst reading={LONG} question fold />
      </StrictMode>,
    );
    expect(fold.aeReadingFold).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(TOGGLE)).toBeNull();
  });

  it("measures against the chat scroller, not the window, when there is one", () => {
    layout({ full: 900, view: 600 });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(3000);
    render(
      <div style={{ overflowY: "auto" }}>
        <AeReadFirst reading={LONG} question fold />
      </div>,
    );
    // 900 is under 40% of the 3000 px scroller, though over 40% of the 600 px window.
    expect(screen.queryByTestId(TOGGLE)).toBeNull();
  });

  it("folds against a short scroller even when the window is tall", () => {
    layout({ full: 900, view: 5000 });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    render(
      <div style={{ overflowY: "auto" }}>
        <AeReadFirst reading={LONG} question fold />
      </div>,
    );
    expect(screen.getByTestId(TOGGLE).getAttribute("aria-expanded")).toBe("false");
  });

  it("scrolls the box into view on Show less only when its top is above the view", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    layout({ top: -80 });
    const above = render(<AeReadFirst reading={LONG} question fold />);
    fireEvent.click(screen.getByTestId(TOGGLE));
    expect(scrollIntoView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(TOGGLE));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    above.unmount();
    scrollIntoView.mockClear();
    vi.restoreAllMocks();
    layout({ top: 40 });
    render(<AeReadFirst reading={LONG} question fold />);
    fireEvent.click(screen.getByTestId(TOGGLE));
    fireEvent.click(screen.getByTestId(TOGGLE));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("keeps the box top where it was when Show the rest grows the card", () => {
    layout();
    let scrollTop = 500;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const open =
        this.getAttribute("data-testid") === "ask-user-question-reading" &&
        (this.children[1] as HTMLElement).style.maxHeight === "";
      // The grown card pushes the box top down by 60 px.
      const top =
        this.getAttribute("data-testid") === "ask-user-question-reading" ? (open ? 160 : 100) : 0;
      return {
        height: 60,
        top,
        bottom: top + 60,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });
    render(
      <div
        data-testid="scroller"
        style={{ overflowY: "auto" }}
        ref={(el) => {
          if (el)
            Object.defineProperty(el, "scrollTop", {
              configurable: true,
              get: () => scrollTop,
              set: (v: number) => {
                scrollTop = v;
              },
            });
        }}
      >
        <AeReadFirst reading={LONG} question fold />
      </div>,
    );
    fireEvent.click(screen.getByTestId(TOGGLE));
    expect(scrollTop).toBe(560);
  });
});
