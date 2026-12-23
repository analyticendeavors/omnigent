import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const release = vi.fn();
vi.mock("@/components/ai-elements/conversation", () => ({
  releaseConversationScrollLock: () => release(),
}));

import { AE_JUMP_BUDGET_MS, AE_JUMP_QUIET_MS, aeJumpToCard } from "./aeJumpToCard";

const READER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

/** A card whose top the test sets; each pin moves it to `pinnedTop`. */
function fakeCard(start: number, pinnedTop = start) {
  const card = { top: start, el: document.createElement("div") };
  card.el.getBoundingClientRect = () => ({ top: card.top }) as DOMRect;
  card.el.scrollIntoView = vi.fn(() => {
    card.top = pinnedTop;
  });
  return card;
}

describe("aeJumpToCard", () => {
  // A working frame queue: ids are unique, and a cancelled frame never runs.
  let frames: Map<number, FrameRequestCallback>;
  let nextId: number;
  let now: number;
  const runFrame = () => {
    const [id, cb] = frames.entries().next().value ?? [];
    if (id === undefined || !cb) return false;
    frames.delete(id);
    cb(now);
    return true;
  };
  const removedReaderListeners = () =>
    vi
      .mocked(window.removeEventListener)
      .mock.calls.filter(([type, , capture]) => READER_EVENTS.includes(type) && capture === true)
      .length;
  beforeEach(() => {
    frames = new Map();
    nextId = 1;
    now = 0;
    release.mockClear();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id);
    });
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(window, "removeEventListener");
  });
  afterEach(() => {
    // End any hold a test left running, so its listeners never reach the next test.
    window.dispatchEvent(new Event("wheel"));
    vi.restoreAllMocks();
  });

  it("jumps at once, with instant behaviour, and releases the bottom-lock", () => {
    const card = fakeCard(0);
    aeJumpToCard(() => card.el);
    expect(release).toHaveBeenCalledOnce();
    expect(card.el.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
  });

  it("re-pins while rows above the card settle, then stops once it holds still for the quiet window", () => {
    const card = fakeCard(900, 300);
    aeJumpToCard(() => card.el);
    // Rows that mounted push the card down twice.
    card.top = 700;
    now = 100;
    runFrame();
    card.top = 520;
    now = 300;
    runFrame();
    expect(card.el.scrollIntoView).toHaveBeenCalledTimes(3);
    now = 300 + AE_JUMP_QUIET_MS - 1;
    runFrame();
    expect(frames.size).toBe(1);
    now = 300 + AE_JUMP_QUIET_MS;
    runFrame();
    expect(frames.size).toBe(0);
    expect(card.el.scrollIntoView).toHaveBeenCalledTimes(3);
    expect(removedReaderListeners()).toBe(4);
  });

  it("stops when the reader scrolls: the queued frame never runs and the listeners go", () => {
    const card = fakeCard(900, 300);
    aeJumpToCard(() => card.el);
    expect(frames.size).toBe(1);
    window.dispatchEvent(new Event("wheel"));
    expect(frames.size).toBe(0);
    expect(removedReaderListeners()).toBe(4);
    card.top = 100;
    expect(runFrame()).toBe(false);
    expect(card.el.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("keeps holding through a held key's auto-repeat, and stops on a fresh key press", () => {
    const card = fakeCard(300);
    aeJumpToCard(() => card.el);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true }));
    expect(frames.size).toBe(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    expect(frames.size).toBe(0);
  });

  it("a second press ends the first hold instead of running two", () => {
    const card = fakeCard(300);
    aeJumpToCard(() => card.el);
    aeJumpToCard(() => card.el);
    expect(frames.size).toBe(1);
    expect(removedReaderListeners()).toBe(4);
  });

  it("gives up after its budget even if the card keeps moving", () => {
    const card = fakeCard(0);
    card.el.getBoundingClientRect = () => ({ top: (card.top += 50) }) as DOMRect;
    aeJumpToCard(() => card.el);
    now = AE_JUMP_BUDGET_MS;
    runFrame();
    expect(frames.size).toBe(0);
    expect(removedReaderListeners()).toBe(4);
  });

  it("waits for a card hidden while its text loads, and pins one that grows in place", () => {
    const card = fakeCard(300);
    let height = 200;
    card.el.getBoundingClientRect = () => ({ top: card.top, height }) as DOMRect;
    const pin = vi.fn();
    aeJumpToCard(() => card.el, { pin });
    height = 0;
    now = AE_JUMP_QUIET_MS + 100;
    runFrame();
    expect(frames.size).toBe(1);
    height = 600;
    now += 16;
    runFrame();
    expect(pin).toHaveBeenCalledTimes(2);
    now += AE_JUMP_QUIET_MS;
    runFrame();
    expect(frames.size).toBe(0);
  });

  it("does nothing when the card is gone", () => {
    aeJumpToCard(() => null);
    expect(release).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
  });
});
