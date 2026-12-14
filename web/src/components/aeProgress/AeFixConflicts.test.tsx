import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { AeFixConflicts } from "./AeFixConflicts";

afterEach(() => vi.useRealTimers());

describe("Fix conflicts cooldown", () => {
  it("turns back into Fix conflicts when the 5 minutes end, with no new clock from above", () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-10T12:00:00Z").getTime();
    vi.setSystemTime(now);
    render(
      <AeFixConflicts
        sessionId="s1"
        prUrl="https://github.com/o/r/pull/5"
        sentAt={(now - 4 * 60_000) / 1000}
        nowMs={now}
      />,
    );
    expect(screen.getByTestId("ae-fix-conflicts")).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent("Fix conflicts");
    expect(screen.getByTestId("ae-fix-conflicts")).toBeEnabled();
  });
});

describe("Fix conflicts in the dock's row", () => {
  it("small keeps the button 24 px on a phone: no 44 px minimum, no auto height", () => {
    render(<AeFixConflicts sessionId="s1" prUrl="https://github.com/o/r/pull/5" nowMs={0} small />);
    const cls = screen.getByTestId("ae-fix-conflicts").className.split(/\s+/);
    expect(cls).toContain("max-md:min-h-0");
    expect(cls).not.toContain("max-md:min-h-11");
    expect(cls).not.toContain("max-md:h-auto");
  });
});
