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
