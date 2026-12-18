import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AeMultiChoice, aeMultiAnswer } from "./AeMultiChoice";

const CHOICES = ["Lower thirds", "Countdown overlay", "Be right back screen", "Logo bug"];

function renderPicker(onSend = vi.fn(), busy = false) {
  render(
    <AeMultiChoice
      choices={CHOICES}
      details={["Name bars", "", "", "Corner logo"]}
      recommended={0}
      busy={busy}
      onSend={onSend}
    />,
  );
  return onSend;
}

afterEach(cleanup);

describe("aeMultiAnswer", () => {
  it("joins the picks with commas in the asker's order, whatever order they were ticked", () => {
    expect(aeMultiAnswer(CHOICES, new Set([3, 0]))).toBe("Lower thirds, Logo bug");
    expect(aeMultiAnswer(CHOICES, new Set())).toBe("");
  });
});

describe("AeMultiChoice", () => {
  it("shows every choice as an unticked checkbox and Send off until one is ticked", () => {
    renderPicker();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    for (const box of boxes) expect(box).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("ae-q-multi-send")).toBeDisabled();
    expect(screen.getByText("Tick any, then Send")).toBeInTheDocument();
    expect(screen.getByTestId("ae-q-recommended")).toBeInTheDocument();
  });

  it("ticks, unticks and sends the picked labels as one comma list", () => {
    const onSend = renderPicker();
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[3]!);
    fireEvent.click(boxes[1]!);
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    expect(boxes[1]).toHaveAttribute("aria-checked", "false");
    expect(boxes[3]).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("2 of 4 picked")).toBeInTheDocument();
    const send = screen.getByTestId("ae-q-multi-send");
    expect(send).toHaveTextContent("Send 2");
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledWith("Lower thirds, Logo bug");
  });

  it("takes no ticks while the card is answered", () => {
    renderPicker(vi.fn(), true);
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
    expect(screen.getByTestId("ae-q-multi-send")).toBeDisabled();
  });

  it("keeps each tick on its own tile when two choices share a label", () => {
    const onSend = vi.fn();
    render(
      <AeMultiChoice
        choices={["Yes", "Yes", "No"]}
        details={["", "", ""]}
        recommended={null}
        busy={false}
        onSend={onSend}
      />,
    );
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[1]!);
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    fireEvent.click(screen.getByTestId("ae-q-multi-send"));
    expect(onSend).toHaveBeenCalledWith("Yes");
  });
});
