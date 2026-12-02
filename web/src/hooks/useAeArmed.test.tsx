import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAeArmed } from "./useAeArmed";

let report: (height: number) => void;
let disconnected = 0;

beforeEach(() => {
  disconnected = 0;
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: ResizeObserverCallback) {
        report = (height) =>
          cb([{ contentRect: { height } } as ResizeObserverEntry], this as ResizeObserver);
      }
      observe() {}
      disconnect() {
        disconnected += 1;
      }
      unobserve() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const out = { armed: () => false };
  function Probe() {
    const ref = useRef<HTMLDivElement>(null);
    out.armed = useAeArmed(ref);
    return <div ref={ref} />;
  }
  render(<Probe />);
  return out;
}

describe("useAeArmed", () => {
  it("is not armed for 500 ms after mount", () => {
    const probe = setup();
    expect(probe.armed()).toBe(false);
    act(() => void vi.advanceTimersByTime(499));
    expect(probe.armed()).toBe(false);
    act(() => void vi.advanceTimersByTime(1));
    expect(probe.armed()).toBe(true);
  });

  it("is not armed for 300 ms after the root changes height, but not for the first report", () => {
    const probe = setup();
    act(() => void vi.advanceTimersByTime(600));
    act(() => report(100));
    expect(probe.armed()).toBe(true);
    act(() => report(100));
    expect(probe.armed()).toBe(true);
    act(() => report(180));
    expect(probe.armed()).toBe(false);
    act(() => void vi.advanceTimersByTime(299));
    expect(probe.armed()).toBe(false);
    act(() => void vi.advanceTimersByTime(1));
    expect(probe.armed()).toBe(true);
  });

  it("disconnects its observer on unmount", () => {
    setup();
    expect(disconnected).toBe(0);
    cleanup();
    expect(disconnected).toBe(1);
  });
});
