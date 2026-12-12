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
let resizeCallback: () => void;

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

function setup(isAtBottom = true) {
  const lock: ConversationScrollLock = {
    stopScroll: vi.fn(),
    state: { isAtBottom, escapedFromLock: false },
  };
  const view = render(<Harness lock={lock} id={`reveal-test-${idCounter++}`} />);
  const scroller = view.getByTestId("scroller");
  const card = view.getByTestId("card");
  // A 700 px card in a 600 px view.
  const pos = { top: 0 };
  card.getBoundingClientRect = () =>
    ({ top: pos.top, bottom: pos.top + 700, height: 700 }) as DOMRect;
  Object.defineProperty(scroller, "clientHeight", { value: 600 });
  const listeners = (el: HTMLElement) => {
    const add = vi.spyOn(el, "addEventListener");
    const remove = vi.spyOn(el, "removeEventListener");
    return { add, remove };
  };
  return { view, scroller, card, pos, scrollerSpy: listeners(scroller), cardSpy: listeners(card) };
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
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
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
    scrollIntoView.mockImplementation(() => {
      s.scroller.scrollTop += 10;
    });
    runFrame();
    expect(countHand(s.scrollerSpy.add)).toBe(0);
    s.scroller.style.overflowY = "auto";
    for (let i = 0; i < 5; i++) runFrame();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(countHand(s.scrollerSpy.add)).toBe(4);
    s.view.unmount();
  });

  it("holds after a first apply that moved nothing, when the card then drifts", () => {
    const s = setup();
    s.scroller.style.overflowY = "auto";
    runFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    s.pos.top = -40;
    act(() => resizeCallback());
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    s.view.unmount();
  });

  it("stops writing after a re-apply that moved nothing, until a resize reopens the hold", () => {
    const s = setup();
    s.scroller.style.overflowY = "auto";
    runFrame();
    s.pos.top = -40;
    runFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    runFrame();
    runFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    act(() => resizeCallback());
    expect(scrollIntoView).toHaveBeenCalledTimes(3);
    s.view.unmount();
  });

  it("reads no scroller geometry and scrolls nothing while the chat is not at the bottom", () => {
    const s = setup(false);
    const rect = vi.spyOn(s.scroller, "getBoundingClientRect");
    s.scroller.style.overflowY = "auto";
    runFrame();
    runFrame();
    act(() => resizeCallback());
    expect(rect).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
    s.view.unmount();
  });

  it("stops on a pointer press on the card and scrolls nothing afterwards", () => {
    const s = setup();
    s.scroller.style.overflowY = "auto";
    runFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(s.card);
    s.pos.top = -40;
    runFrame();
    runFrame();
    act(() => resizeCallback());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    s.view.unmount();
  });
});

// One chat scroller that answered cards leave and new cards join (the handoff, 2026-12-12).
function Stack({ lock, cards }: { lock: ConversationScrollLock; cards: [string, number][] }) {
  return (
    <ConversationScrollLockContext.Provider value={lock}>
      <div data-testid="chat" style={{ overflowY: "auto" }}>
        <div>
          {cards.map(([id, height]) => (
            <StackCard key={id} id={id} height={height} />
          ))}
        </div>
      </div>
    </ConversationScrollLockContext.Provider>
  );
}

function StackCard({ id, height }: { id: string; height: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useAeRevealTop(ref, true, id);
  return (
    <div data-testid={id} data-h={height}>
      <span ref={ref} />
    </div>
  );
}

describe("useAeRevealTop after an answer", () => {
  beforeEach(() => {
    // Each card's height comes from its data-h; everything sits at the top of a 600 px view.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const h = Number(this.dataset.h ?? 0);
      return { top: 0, bottom: h, height: h } as DOMRect;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  function answerThenNext(nextHeight: number, between?: (chat: HTMLElement) => void) {
    const n = idCounter++;
    const [a, b] = [`handoff-a-${n}`, `handoff-b-${n}`];
    const lock: ConversationScrollLock = {
      stopScroll: vi.fn(),
      scrollToBottom: vi.fn(),
      state: { isAtBottom: true, escapedFromLock: false },
    };
    const view = render(<Stack lock={lock} cards={[[a, 700]]} />);
    const chat = view.getByTestId("chat");
    Object.defineProperty(chat, "clientHeight", { value: 600 });
    runFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(lock.state.isAtBottom).toBe(false);
    // The answer is a tap on the card: it must not count as a scroll by hand.
    fireEvent.pointerDown(view.getByTestId(a));
    view.rerender(<Stack lock={lock} cards={[]} />);
    between?.(chat);
    scrollIntoView.mockClear();
    view.rerender(<Stack lock={lock} cards={[[b, nextHeight]]} />);
    runFrame();
    runFrame();
    return { view, lock };
  }

  it("opens the next tall card at its top", () => {
    const { view, lock } = answerThenNext(900);
    expect(scrollIntoView).toHaveBeenCalled();
    expect(lock.scrollToBottom).not.toHaveBeenCalled();
    view.unmount();
  });

  it("brings the bottom follow back for the next card that fits", () => {
    const { view, lock } = answerThenNext(300);
    expect(lock.scrollToBottom).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
    view.unmount();
  });

  it("leaves the view alone after a scroll by hand since the answer", () => {
    for (const hand of [fireEvent.wheel, fireEvent.touchMove, fireEvent.keyDown]) {
      const { view, lock } = answerThenNext(900, (chat) => void hand(chat));
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(lock.scrollToBottom).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("leaves the view alone once the window is over", () => {
    const { view, lock } = answerThenNext(300, () => void vi.advanceTimersByTime(5001));
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(lock.scrollToBottom).not.toHaveBeenCalled();
    view.unmount();
  });
});
