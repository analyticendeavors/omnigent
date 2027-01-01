// The Send card with its third choice, on the real card (omnigent-ae, 2027-01-01).

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
import { AE_PAIR_ALLOW_DETAIL, AE_PAIR_ALLOW_VALUE } from "@/lib/aePairAllow";
import { ApprovalCard } from "./ApprovalCard";

const question = 'Send this note to "Build chat"?';
const TWO = ["Send it", "Do not send"];
const THREE = [...TWO, AE_PAIR_ALLOW_VALUE];

function Card({ values, toolName = "mcp:ae", onSubmit = vi.fn() }: CardProps) {
  useAeCardKeys();
  return (
    <div data-ae-main-chat="">
      <div data-ae-question="q">
        <ApprovalCard
          elicitationId="elic_pair"
          message={`ae asks: To: "Build chat".\n\nMerged.\n\nQuestion: ${question}`}
          phase="pre_tool_use"
          policyName="claude_native_permission"
          contentPreview=""
          toolName={toolName}
          requestedSchema={{
            type: "object",
            properties: { choice: { type: "string", enum: values, title: question } },
            required: ["choice"],
          }}
          status="pending"
          response={null}
          onSubmit={onSubmit}
        />
      </div>
    </div>
  );
}
interface CardProps {
  values: string[];
  toolName?: string | null;
  onSubmit?: () => void;
}
const choices = () => screen.getByTestId("approval-card-choices");
const grid = () => choices().querySelector(".grid")!;
const key = (k: string) =>
  act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: k, cancelable: true })));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // jsdom has no layout: every element counts as in view.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 10, 100, 40));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the third choice of the Send card", () => {
  it("is a tile of its own under the same two-column grid", () => {
    render(<Card values={TWO} />);
    const before = { grid: grid().className, two: grid().innerHTML };
    cleanup();
    render(<Card values={THREE} />);
    expect(grid().className).toBe(before.grid);
    expect(grid().innerHTML).toBe(before.two);
    const tile = screen.getByTestId("ae-pair-allow");
    expect(grid().contains(tile)).toBe(false);
    expect(tile.className).toContain("w-full");
    expect(tile.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("has its full name and its second line for a screen reader, and is never recommended", () => {
    render(<Card values={THREE} />);
    const tile = screen.getByRole("button", { name: AE_PAIR_ALLOW_VALUE });
    expect(tile).toHaveAccessibleDescription(AE_PAIR_ALLOW_DETAIL);
    expect(within(choices()).queryByText("Recommended")).toBeNull();
    expect(tile).not.toHaveAttribute("data-recommended", "true");
  });

  it("sends its exact value once", () => {
    const onSubmit = vi.fn();
    render(<Card values={THREE} onSubmit={onSubmit} />);
    const tile = screen.getByTestId("ae-pair-allow");
    fireEvent.click(tile);
    fireEvent.click(tile);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]!.slice(0, 3)).toEqual([
      "elic_pair",
      "accept",
      { choice: AE_PAIR_ALLOW_VALUE },
    ]);
  });

  it("sends the exact message the card holds with the press, prefix included", () => {
    const onSubmit = vi.fn();
    render(<Card values={THREE} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByTestId("ae-pair-allow"));
    expect(onSubmit).toHaveBeenCalledWith(
      "elic_pair",
      "accept",
      { choice: AE_PAIR_ALLOW_VALUE },
      { ae_pair_shown: `ae asks: To: "Build chat".\n\nMerged.\n\nQuestion: ${question}` },
    );
  });

  it("leaves a plain tile's answer as it was", () => {
    const onSubmit = vi.fn();
    render(<Card values={THREE} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: /Send it$/ }));
    expect(onSubmit.mock.calls).toEqual([["elic_pair", "accept", { choice: "Send it" }]]);
  });

  it("takes no number key, while 1 still sends", () => {
    const onSubmit = vi.fn();
    render(<Card values={THREE} onSubmit={onSubmit} />);
    const tile = screen.getByTestId("ae-pair-allow");
    expect(tile).not.toHaveAttribute("data-ae-choice-index");
    expect(tile).not.toHaveAttribute("aria-keyshortcuts");
    act(() => void vi.advanceTimersByTime(700));
    key("3");
    expect(onSubmit).not.toHaveBeenCalled();
    key("1");
    expect(onSubmit.mock.calls[0]!.slice(0, 3)).toEqual([
      "elic_pair",
      "accept",
      { choice: "Send it" },
    ]);
  });

  it("is a plain tile when another server, or nobody known, sends the same words", () => {
    for (const toolName of ["mcp:other", null]) {
      render(<Card values={THREE} toolName={toolName} />);
      expect(screen.queryByTestId("ae-pair-allow")).toBeNull();
      expect(screen.queryByText(AE_PAIR_ALLOW_DETAIL)).toBeNull();
      expect(grid().querySelectorAll("button")).toHaveLength(3);
      cleanup();
    }
  });

  it("leaves the two-button card with two tiles and nothing else", () => {
    render(<Card values={TWO} />);
    expect(screen.queryByTestId("ae-pair-allow")).toBeNull();
    expect(grid().parentElement!.children).toHaveLength(1);
    expect(grid().querySelectorAll("button")).toHaveLength(2);
  });
});
