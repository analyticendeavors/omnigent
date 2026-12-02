import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AeReadFirst } from "./AeReadFirst";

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
