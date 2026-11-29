import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeFinishedCardOf } from "@/lib/aeMasterCard";
import { changed, finishedSchema } from "@/lib/aeMasterCardFixture";
import { AeAnsweredFinished, AeFinishedListCard } from "./AeFinishedListCard";

afterEach(cleanup);

const draw = (schema = finishedSchema(), onChoose = vi.fn()) => {
  const card = aeFinishedCardOf(schema)!;
  render(
    <MemoryRouter>
      <AeFinishedListCard card={card} onChoose={onChoose} />
    </MemoryRouter>,
  );
  return { card, onChoose };
};

describe("AeFinishedListCard", () => {
  it("is one named group with a row, a box and a link per session", () => {
    draw();
    expect(screen.getByRole("group", { name: "Finished sessions" })).toBeDefined();
    expect(screen.getByText("3 finished sessions")).toBeDefined();
    expect(screen.getByText("Merged ones start ticked")).toBeDefined();
    expect(screen.getAllByTestId("ae-finished-row")).toHaveLength(3);
    const box = screen.getByRole("checkbox", { name: "Close Session 1" });
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByRole("checkbox", { name: "Close Session 2" }).getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.getByRole("link", { name: "Session 1" }).getAttribute("href")).toContain("/c/");
    expect(screen.getByTestId("ae-finished-chip").textContent).toBe("418 · merged");
    expect(screen.getByText("Shipped item 1")).toBeDefined();
  });

  it("shows a status chip only for a session that is not in review", () => {
    draw();
    const chips = screen.getAllByTestId("ae-finished-status");
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toBe("working");
  });

  it("counts the ticks on the primary button and disables it at zero", () => {
    draw();
    const close = screen.getByRole("button", { name: /^Close \d+ ticked$/ });
    expect(close.textContent).toBe("Close 1 ticked");
    expect(close.getAttribute("aria-label")).toBeNull();
    expect(screen.getByRole("button", { name: "Close 1 ticked" })).toBe(close);
    fireEvent.click(screen.getByRole("checkbox", { name: "Close Session 2" }));
    expect(close.textContent).toBe("Close 2 ticked");
    fireEvent.click(screen.getByRole("checkbox", { name: "Close Session 1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Close Session 2" }));
    expect(close.hasAttribute("disabled")).toBe(true);
  });

  it("submits the choice with an explicit true or false per row, once", () => {
    const { onChoose } = draw();
    fireEvent.click(screen.getByRole("checkbox", { name: "Close Session 3" }));
    fireEvent.click(screen.getByRole("button", { name: /^Close \d+ ticked$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Close \d+ ticked$/ }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({
      choice: "Close ticked",
      s1: true,
      s2: false,
      s3: true,
    });
    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
    }
  });

  it("submits Leave and Stop with the unchanged ticks", () => {
    const { onChoose } = draw();
    fireEvent.click(screen.getByRole("button", { name: "Leave all open" }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({
      choice: "Leave all open",
      s1: true,
      s2: false,
      s3: false,
    });
    cleanup();
    const stopped = draw();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stopped.onChoose.mock.calls[0][0].choice).toBe("Stop");
  });

  it("draws a single row with a singular heading", () => {
    draw(finishedSchema(1));
    expect(screen.getByText("1 finished session")).toBeDefined();
  });

  it("headlines a named session as the one to close, not as a finished session", () => {
    draw(changed(finishedSchema(1), (card) => (card.mode = "only")));
    expect(screen.getByText("Session to close")).toBeDefined();
    expect(screen.queryByText("1 finished session")).toBeNull();
  });

  it("shows a quiet chip for a session whose pull request state is unknown", () => {
    const schema = changed(finishedSchema(2), (card) => {
      (card.rows as Record<string, unknown>[])[1].pr_unknown = true;
    });
    draw(schema);
    const chips = screen.getAllByTestId("ae-finished-unknown");
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toBe("state unavailable");
    expect(screen.getAllByTestId("ae-finished-chip")).toHaveLength(1);
  });

  it("draws text from the data as text, never as HTML", () => {
    const schema = changed(finishedSchema(), (card) => {
      (card.rows as Record<string, unknown>[])[1].line = "<b>bold</b> **x**";
    });
    draw(schema);
    expect(screen.getByText("<b>bold</b> **x**")).toBeDefined();
    expect(document.querySelector("b, strong, em")).toBeNull();
  });

  it("wraps hostile text inside the card instead of widening it", () => {
    const long = "x".repeat(80);
    const schema = changed(finishedSchema(), (card) => {
      const row = (card.rows as Record<string, unknown>[])[0];
      (row.session as Record<string, unknown>).title = long;
      row.line = "y".repeat(100);
    });
    draw(schema);
    const root = screen.getByTestId("ae-finished-card");
    expect(root.className).toContain("@container/mcard");
    expect(screen.getByRole("link", { name: long }).className).toContain("overflow-wrap:anywhere");
    expect(screen.getByText("y".repeat(100)).className).toContain("overflow-wrap:anywhere");
    expect(within(root).getByRole("button", { name: "Stop" }).className).toContain("min-w-0");
  });
});

describe("AeAnsweredFinished", () => {
  it("folds to one line that never says anything closed", () => {
    const card = aeFinishedCardOf(finishedSchema())!;
    render(
      <AeAnsweredFinished
        card={card}
        response={{ action: "accept", content: { choice: "Close ticked", s1: true } }}
      />,
    );
    const line = screen.getByTestId("ae-finished-answered");
    expect(line.textContent).toContain('You picked "Close 1 ticked"');
    expect(line.textContent).not.toMatch(/closed|sent|delivered/i);
  });
});
