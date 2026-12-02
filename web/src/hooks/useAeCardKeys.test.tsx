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
    <div data-ae-question="q" ref={ref}>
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

function press(key: string) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

describe("useAeCardKeys on a permission card", () => {
  it("a digit only focuses tile n and never approves", () => {
    const { getAllByRole } = render(<App />);
    press("1");
    expect(document.activeElement).toBe(getAllByRole("button")[0]);
    expect(approve).not.toHaveBeenCalled();
    press("2");
    expect(document.activeElement).toBe(getAllByRole("button")[1]);
  });
  it("Esc rejects when the card owns the keys", () => {
    render(<App />);
    press("Escape");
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
