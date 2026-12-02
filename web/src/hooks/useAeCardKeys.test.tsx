import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/store/chatStore", () => ({
  useChatStore: { getState: () => ({ conversationId: "c1" }) },
}));

import { useAeCardKeyRegistration, useAeCardKeys } from "./useAeCardKeys";

const approve = vi.fn();
const reject = vi.fn();

function Permission() {
  const ref = useRef<HTMLDivElement>(null);
  useAeCardKeyRegistration({
    kind: "permission",
    root: () => ref.current,
    escape: () => {
      reject();
      return true;
    },
  });
  return (
    <div data-ae-main-chat="" data-ae-question="q" ref={ref}>
      <button type="button" data-ae-choice-index="1" onClick={approve}>
        Approve
      </button>
      <button type="button" data-ae-choice-index="2">
        Other
      </button>
    </div>
  );
}

function App() {
  useAeCardKeys();
  return <Permission />;
}

afterEach(() => vi.clearAllMocks());

// jsdom has no layout: report every element as inside the viewport.
vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
  top: 10,
  bottom: 50,
  left: 0,
  right: 100,
  width: 100,
  height: 40,
  x: 0,
  y: 10,
  toJSON: () => ({}),
});

function pressOn(el: Element, key: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

function press(key: string) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

describe("useAeCardKeys on a permission card", () => {
  it("from the page body a permission card gets no key at all", () => {
    render(<App />);
    for (const k of ["1", "2", "Enter", "Escape"]) press(k);
    expect(approve).not.toHaveBeenCalled();
    expect(reject).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
  it("with focus inside, a digit does nothing and never approves; Esc rejects", () => {
    const { getAllByRole } = render(<App />);
    const [first, second] = getAllByRole("button") as [HTMLElement, HTMLElement];
    first.focus();
    pressOn(first, "2");
    expect(document.activeElement).toBe(first);
    expect(approve).not.toHaveBeenCalled();
    pressOn(second, "Escape");
    expect(reject).toHaveBeenCalledTimes(1);
  });
  it("a digit with focus in the composer reaches the composer", () => {
    render(<App />);
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    const ev = new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true });
    ta.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(ta);
    ta.remove();
  });
});
