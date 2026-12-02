import { act, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConversationScrollLockContext,
  type ConversationScrollLock,
} from "@/components/ai-elements/conversation";
import { useAeRevealTop } from "./useAeRevealTop";

const HAND = ["wheel", "touchmove", "keydown", "pointerdown"];
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let disconnect: ReturnType<typeof vi.fn>;
let scrollIntoView: ReturnType<typeof vi.fn>;
let idCounter = 0;

function Card({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useAeRevealTop(ref, true, id);
  return (
    <div data-testid="scroller" style={{ overflowY: "visible" }}>
      <div>
        <div data-testid="card">
          <span ref={ref} />
        </div>
      </div>
    </div>
  );
}

function Harness({ lock, id }: { lock: ConversationScrollLock; id: string }) {
  return (
    <ConversationScrollLockContext.Provider value={lock}>
      <Card id={id} />
    </ConversationScrollLockContext.Provider>
  );
}

function setup() {
  const lock: ConversationScrollLock = {
    stopScroll: vi.fn(),
    state: { isAtBottom: true, escapedFromLock: false },
  };
  const view = render(<Harness lock={lock} id={`reveal-test-${idCounter++}`} />);
  const scroller = view.getByTestId("scroller");
  const card = view.getByTestId("card");
  // A 700 px card in a 600 px view.
  card.getBoundingClientRect = () => ({ top: 0, bottom: 700, height: 700 }) as DOMRect;
  Object.defineProperty(scroller, "clientHeight", { value: 600 });
  const listeners = (el: HTMLElement) => {
    const add = vi.spyOn(el, "addEventListener");
    const remove = vi.spyOn(el, "removeEventListener");
    return { add, remove };
  };
  return { view, scroller, card, scrollerSpy: listeners(scroller), cardSpy: listeners(card) };
}
const runFrame = () =>
  act(() => {
    const due = [...frames.entries()];
    frames.clear();
    for (const [, cb] of due) cb(0);
  });
const countHand = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter(([type]) => HAND.includes(type as string)).length;

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  nextFrame = 1;
  disconnect = vi.fn();
  scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollIntoView = scrollIntoView as never;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(nextFrame, cb);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect = disconnect;
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useAeRevealTop", () => {
  it("leaves no frame, observer, listener or timer behind after the window or an unmount", () => {
    for (const how of ["window", "unmount"] as const) {
      const s = setup();
      s.scroller.style.overflowY = "auto";
      runFrame();
      expect(scrollIntoView).toHaveBeenCalled();
      if (how === "window") act(() => void vi.advanceTimersByTime(1600));
      else s.view.unmount();
      expect(frames.size).toBe(0);
      expect(disconnect).toHaveBeenCalled();
      expect(countHand(s.cardSpy.remove)).toBe(4);
      expect(countHand(s.scrollerSpy.remove)).toBe(4);
      expect(vi.getTimerCount()).toBe(0);
      if (how === "window") s.view.unmount();
    }
  });

  it("attaches each hand listener to a late scroller once", () => {
    const s = setup();
    runFrame();
    expect(countHand(s.scrollerSpy.add)).toBe(0);
    s.scroller.style.overflowY = "auto";
    runFrame();
    runFrame();
    runFrame();
    expect(countHand(s.scrollerSpy.add)).toBe(4);
    s.view.unmount();
  });

  it("stops on a pointer press on the card and scrolls nothing afterwards", () => {
    const s = setup();
    fireEvent.pointerDown(s.card);
    s.scroller.style.overflowY = "auto";
    runFrame();
    runFrame();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    s.view.unmount();
  });
});
