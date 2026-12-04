import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AeChoiceField } from "@/lib/aeChoiceButtons";
import { AeChoiceButtons } from "./AeChoiceButtons";

const long =
  "Fix it now: one builder on omnigent-ae changes the scheduler so a check-in reuses your orchestrator chat";

const field: AeChoiceField = {
  name: "q",
  title: "Which fix?",
  description: "",
  needsReject: false,
  choices: [
    { value: "a", label: long, fullLabel: "Fix it now" },
    { value: "b", label: "Park it", fullLabel: "Park it" },
  ],
};

describe("AeChoiceButtons on a phone", () => {
  it("lets a long label wrap inside a tile that cannot outgrow its column", () => {
    render(<AeChoiceButtons field={field} onChoose={vi.fn()} onReject={vi.fn()} />);
    const tile = screen.getByRole("button", { name: "Fix it now" });
    // jsdom has no layout: these classes are what keep the tile inside the column.
    expect(tile.className).toContain("min-w-0");
    expect(tile.className).not.toContain("whitespace-nowrap");
    expect(tile.textContent).toContain(long);
    // The tile sits in its own min-w-0 wrapper (beside the Details toggle), then the column.
    expect(tile.parentElement?.className).toContain("min-w-0");
    expect(tile.parentElement?.parentElement?.parentElement?.className).toContain("min-w-0");
  });

  it("sends exactly the tile's value, once, and draws no Dismiss when a choice declines", () => {
    const onChoose = vi.fn();
    const onReject = vi.fn();
    render(<AeChoiceButtons field={field} onChoose={onChoose} onReject={onReject} />);
    const tile = screen.getByRole("button", { name: "Park it" });
    fireEvent.click(tile);
    fireEvent.click(tile);
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({ q: "b" });
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(onReject).not.toHaveBeenCalled();
  });

  it("draws one Dismiss that calls onReject when no choice declines", () => {
    const onReject = vi.fn();
    render(
      <AeChoiceButtons
        field={{ ...field, needsReject: true }}
        onChoose={vi.fn()}
        onReject={onReject}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onReject).toHaveBeenCalledOnce();
  });
});
