import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeMasterCardOf } from "@/lib/aeMasterCard";
import { cardSchema, SESSION_ID } from "@/lib/aeMasterCardFixture";
import { AeAnsweredQuestion, AeQuestionCard } from "./AeQuestionCard";

afterEach(cleanup);

const draw = (schema = cardSchema(), onChoose = vi.fn()) => {
  const card = aeMasterCardOf(schema)!;
  render(
    <MemoryRouter>
      <AeQuestionCard card={card} onChoose={onChoose} />
    </MemoryRouter>,
  );
  return { card, onChoose };
};

describe("AeQuestionCard", () => {
  it("draws the header, session row, quote, question and one tile per choice", () => {
    draw();
    expect(screen.getByText("Master chat")).toBeDefined();
    expect(screen.getByText("question 2 of 3")).toBeDefined();
    expect(screen.getByTestId("ae-card-ref").textContent).toBe("ref 7Q2K");
    expect(screen.getByTestId("ae-card-pips").children).toHaveLength(3);
    expect(screen.getByText("waiting 12 m")).toBeDefined();
    expect(screen.getByText("Refunds")).toBeDefined();
    expect(screen.getByText("Before it asked, the session wrote:")).toBeDefined();
    expect(screen.getByText("The export works for orders.")).toBeDefined();
    expect(screen.getByRole("group", { name: "Export refunds too?" })).toBeDefined();
    const tile = screen.getByRole("button", { name: "1. File it (the session recommends)" });
    expect(tile.getAttribute("data-recommended")).toBe("true");
    expect(within(tile).getByText("1")).toBeDefined();
    expect(within(tile).getByText("File it")).toBeDefined();
    expect(within(tile).getByText("The session recommends")).toBeDefined();
    expect(tile.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(tile.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Ship without refunds",
    );
    const other = screen.getByRole("button", { name: "2. Add it now" });
    expect(within(other).queryByText("The session recommends")).toBeNull();
  });

  it("folds the quote to two lines and lays tiles out by container width", () => {
    draw();
    expect(screen.getByTestId("ae-clamped-message").className).toContain("line-clamp-2");
    expect(screen.getByTestId("ae-question-card").className).toContain("@container/mcard");
    expect(
      screen.getByRole("button", { name: "2. Add it now" }).parentElement?.className,
    ).toContain("@md/mcard:grid-cols-2");
  });

  it("has Skip, the stop label with the full value as the name, no Reject, and an Open link", () => {
    draw();
    expect(
      screen.getByRole("button", { name: "Skip this one (ask me again later)" }).textContent,
    ).toBe("Skip");
    expect(
      screen.getByRole("button", { name: "Stop for now (keep the other 1 for later)" }).textContent,
    ).toBe("Stop, 1 more waits");
    expect(screen.queryByRole("button", { name: /reject/i })).toBeNull();
    const open = screen.getByRole("link", { name: /Open the session/ });
    expect(open.getAttribute("href")).toContain(`/c/${SESSION_ID}`);
    expect(screen.getByRole("link", { name: "Add CSV export" }).getAttribute("href")).toContain(
      `/c/${SESSION_ID}`,
    );
  });

  it("submits exactly the tile's value once and disables every control", () => {
    const { onChoose } = draw();
    fireEvent.click(screen.getByRole("button", { name: "2. Add it now" }));
    fireEvent.click(screen.getByRole("button", { name: "1. File it (the session recommends)" }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({ choice: "2. Add it now" });
    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
    }
  });

  it("submits Skip by its full value", () => {
    const { onChoose } = draw();
    fireEvent.click(screen.getByRole("button", { name: "Skip this one (ask me again later)" }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({
      choice: "Skip this one (ask me again later)",
    });
  });

  it("draws text from the data as text, never as HTML or markdown", () => {
    const schema = cardSchema([
      { label: "<b>x</b>", means: "**bold** <i>i</i>", recommended: true },
      { label: "y" },
    ]);
    draw(schema);
    expect(screen.getByText("<b>x</b>")).toBeDefined();
    expect(screen.getByText("**bold** <i>i</i>")).toBeDefined();
    expect(document.querySelector("b, i, strong, em")).toBeNull();
  });

  it("shows no pips past twelve questions", () => {
    const schema = cardSchema();
    (schema["x-ae-card"] as Record<string, unknown>).total = 13;
    draw(schema);
    expect(screen.queryByTestId("ae-card-pips")).toBeNull();
  });
});

describe("AeAnsweredQuestion", () => {
  it("is one line with the session title and the pick, and never says sent", () => {
    const card = aeMasterCardOf(cardSchema())!;
    render(
      <AeAnsweredQuestion
        card={card}
        response={{ action: "accept", content: { choice: card.choices[0].value } }}
      />,
    );
    const line = screen.getByTestId("ae-question-answered");
    expect(line.textContent).toBe('Add CSV export· You picked "File it"');
    expect(line.textContent).not.toMatch(/sent|delivered/i);
  });
});
