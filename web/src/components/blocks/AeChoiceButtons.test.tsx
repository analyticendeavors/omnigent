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

  it("draws no reply box unless the card hands it one", () => {
    render(<AeChoiceButtons field={field} onChoose={vi.fn()} onReject={vi.fn()} />);
    expect(screen.queryByTestId("ae-typed-answer")).toBeNull();
  });

  it("sends typed words once, trimmed, and then no tile answers", () => {
    const onSend = vi.fn();
    const onChoose = vi.fn();
    render(
      <AeChoiceButtons
        field={field}
        onChoose={onChoose}
        onReject={vi.fn()}
        typed={{ mode: "answer", onSend }}
      />,
    );
    const box = screen.getByPlaceholderText("Or type your own answer…");
    const send = screen.getByTestId("ae-typed-answer-send") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "   " } });
    expect(send.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "  Say F2 or larger  " } });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Say F2 or larger");
    fireEvent.click(screen.getByRole("button", { name: "Park it" }));
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("sends on Enter, keeps Shift+Enter for a new line, and says what a decline box does", () => {
    const onSend = vi.fn();
    render(
      <AeChoiceButtons
        field={field}
        onChoose={vi.fn()}
        onReject={vi.fn()}
        typed={{ mode: "decline", onSend }}
      />,
    );
    const box = screen.getByPlaceholderText("Or say no, and what to do instead…");
    expect(box.getAttribute("aria-label")).toBe("Decline, and say what to do instead");
    fireEvent.change(box, { target: { value: "No, use staging" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith("No, use staging");
  });

  it("a tile press quiets the reply box", () => {
    const onSend = vi.fn();
    render(
      <AeChoiceButtons
        field={field}
        onChoose={vi.fn()}
        onReject={vi.fn()}
        typed={{ mode: "answer", onSend }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Park it" }));
    const box = screen.getByTestId("ae-typed-answer-box") as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
  });

  it("opens the reply box with the words of an answer the server refused", () => {
    const onSend = vi.fn();
    render(
      <AeChoiceButtons
        field={field}
        onChoose={vi.fn()}
        onReject={vi.fn()}
        typed={{ mode: "answer", onSend, draft: "Say F2 or larger" }}
      />,
    );
    const box = screen.getByTestId("ae-typed-answer-box") as HTMLTextAreaElement;
    expect(box.value).toBe("Say F2 or larger");
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Say F2 or larger");
  });
});
