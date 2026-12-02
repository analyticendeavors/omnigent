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
  function setup() {
    const resizers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resizers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("IntersectionObserver", undefined);
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    document.body.appendChild(scroller);
    let targetTop = 1500;
    scroller.getBoundingClientRect = () => ({ bottom: 800 }) as DOMRect;
    const view = render(
      <>
        <AeReadFirst reading="read me" question />
        <div data-testid="target" />
      </>,
      { container: scroller.appendChild(document.createElement("div")) },
    );
    screen.getByTestId("target").getBoundingClientRect = () => ({ top: targetTop }) as DOMRect;
    // Mount measured before the stub; re-measure through the scroller's own event.
    return {
      scroller,
      resizers,
      flush: () => act(() => frames.splice(0).forEach((cb) => cb())),
      move: (top: number) => {
        targetTop = top;
      },
      view,
    };
  }

  it("shows while the question is below the view, hides after a scroll or a resize brings it in", () => {
    const t = setup();
    act(() => t.scroller.dispatchEvent(new Event("scroll")));
    t.flush();
    expect(screen.queryByTestId("ask-user-question-jump")).not.toBeNull();
    t.move(300);
    act(() => t.scroller.dispatchEvent(new Event("scroll")));
    t.flush();
    expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
    t.move(1500);
    act(() => t.scroller.dispatchEvent(new Event("scroll")));
    t.flush();
    expect(screen.queryByTestId("ask-user-question-jump")).not.toBeNull();
    t.move(300);
    act(() => t.resizers.forEach((cb) => cb()));
    t.flush();
    expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
    t.scroller.remove();
  });
});
