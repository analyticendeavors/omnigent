import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeQueueCardOf } from "@/lib/aeMasterCard";
import { queueSchema } from "@/lib/aeMasterCardFixture";
import { AeAnsweredQueue, AeQueueCard } from "./AeQueueCard";

afterEach(cleanup);

const draw = (schema = queueSchema(), onChoose = vi.fn()) => {
  const card = aeQueueCardOf(schema)!;
  render(
    <MemoryRouter>
      <AeQueueCard card={card} onChoose={onChoose} />
    </MemoryRouter>,
  );
  return { card, onChoose };
};

describe("AeQueueCard", () => {
  it("is one named group with three counted groups, names as links and a fixed notice", () => {
    draw();
    expect(screen.getByRole("group", { name: "What waits on you" })).toBeDefined();
    expect(screen.getByText("7 wait on you")).toBeDefined();
    expect(screen.getByTestId("ae-queue-notice").textContent).toContain("Nothing is checked here");
    expect(screen.getByTestId("ae-queue-questions").textContent).toContain("oldest 2d 4h");
    expect(screen.getByTestId("ae-queue-finished").textContent).toContain("1 merged");
    expect(screen.getByTestId("ae-queue-there").textContent).toContain("waits on an MCP form");
    expect(screen.getByRole("link", { name: "Session 1" }).getAttribute("href")).toContain("/c/");
    expect(screen.getByText("1 more")).toBeDefined();
  });

  it("wears no ref chip and has no Reject", () => {
    draw();
    expect(screen.queryByTestId("ae-card-ref")).toBeNull();
    expect(screen.queryByRole("button", { name: /reject|stop/i })).toBeNull();
  });

  it("starts where the owner taps, once", () => {
    const { onChoose } = draw();
    const button = screen.getByRole("button", { name: "Start with the finished ones" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith({ choice: "Start with the finished ones" });
    expect(screen.getByRole("button", { name: "Not now" }).hasAttribute("disabled")).toBe(true);
  });

  it("offers a start only for a group that has something", () => {
    draw(queueSchema({ finished: 0 }));
    expect(screen.queryByRole("button", { name: "Start with the finished ones" })).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeDefined();
  });

  it("wraps hostile names and every button so nothing can widen the card", () => {
    const long = "w".repeat(70);
    draw(queueSchema({ titles: long }));
    const root = screen.getByTestId("ae-queue-card");
    expect(root.className).toContain("overflow-hidden");
    expect(root.className).toContain("min-w-0");
    for (const link of screen.getAllByRole("link")) {
      expect(link.className).toContain("overflow-wrap:anywhere");
    }
    for (const button of screen.getAllByRole("button")) {
      expect(button.className).toContain("min-w-0");
      expect(button.className).toContain("whitespace-normal");
    }
  });
});

describe("AeAnsweredQueue", () => {
  it("folds to one line that never says anything started or was sent", () => {
    const card = aeQueueCardOf(queueSchema())!;
    render(
      <AeAnsweredQueue
        card={card}
        response={{ action: "accept", content: { choice: "Start with the questions" } }}
      />,
    );
    const line = screen.getByTestId("ae-queue-answered");
    expect(line.textContent).toContain('You picked "Start with the questions"');
    expect(line.textContent).not.toMatch(/sent|started|delivered/i);
  });
});
