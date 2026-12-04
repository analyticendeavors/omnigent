import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeAskCardOf } from "@/lib/aeMasterCard";
import { askSchema, SESSION_ID } from "@/lib/aeMasterCardFixture";
import { AeAnsweredAsk, AeAskCard } from "./AeQuestionCard";

afterEach(cleanup);

const draw = (schema = askSchema(undefined, { walk: true, session: true, waited: "2d 14h" })) => {
  const onChoose = vi.fn();
  const card = aeAskCardOf(schema)!;
  render(
    <MemoryRouter>
      <AeAskCard card={card} onChoose={onChoose} />
    </MemoryRouter>,
  );
  return { card, onChoose };
};

describe("AeAskCard", () => {
  it("says whose words these are and shows no ref, pips, count or numbers", () => {
    draw();
    expect(screen.getByText("Master chat asks")).toBeDefined();
    expect(screen.getByTestId("ae-ask-notice").textContent).toBe(
      "Written by the master chat, not checked by the server",
    );
    expect(screen.queryByTestId("ae-card-ref")).toBeNull();
    expect(screen.queryByTestId("ae-card-pips")).toBeNull();
    expect(screen.queryByText(/question \d+ of/)).toBeNull();
    expect(screen.queryByText("The session recommends")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getByText("waiting 2d 14h")).toBeDefined();
    const link = screen.getByRole("link", { name: "Episode 4 redraw" });
    expect(link.getAttribute("href")).toContain(`/c/${SESSION_ID}`);
    expect(screen.getByRole("link", { name: /Open the session/ })).toBeDefined();
  });

  it("draws a plain Recommended tag and a relay line that says exactly what goes", () => {
    draw();
    const tile = screen.getByRole("button", { name: "Hold for the thumbnail (Recommended)" });
    expect(within(tile).getByText("Recommended")).toBeDefined();
    expect(within(tile).getByText("Hold for the thumbnail").className).toContain("font-semibold");
    expect(
      within(tile).getByText('Sends exactly "Hold for the thumbnail" to Episode 4 redraw'),
    ).toBeDefined();
    const other = screen.getByRole("button", { name: "Upload now" });
    expect(within(other).queryByText("Recommended")).toBeNull();
  });

  it("offers Skip and Stop in a walk and one tap only", () => {
    const { card, onChoose } = draw();
    expect(screen.queryByText(AE_NOT_NOW)).toBeNull();
    const stop = screen.getByRole("button", { name: card.stop!.value });
    expect(stop.textContent).toBe("Stop, 8 more wait");
    fireEvent.click(stop);
    fireEvent.click(stop);
    fireEvent.click(screen.getByRole("button", { name: "Upload now" }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith({ choice: card.stop!.value });
  });

  it("draws Not now and no session line outside a walk", () => {
    draw(
      askSchema([{ label: "Wait", means: "Hold the slot", recommended: true }, { label: "Park" }]),
    );
    expect(screen.getByText("Hold the slot")).toBeDefined();
    expect(screen.getByRole("button", { name: AE_NOT_NOW })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open the session/ })).toBeNull();
  });

  it("keeps hostile strings inside the card", () => {
    const long = "x".repeat(80);
    draw(
      askSchema([{ label: long, means: "m".repeat(200), recommended: true }, { label: "ok" }], {
        extra: { question: "q".repeat(400) },
      }),
    );
    const root = screen.getByTestId("ae-ask-card");
    expect(root.className).toContain("overflow-clip");
    for (const el of root.querySelectorAll("span")) {
      if (el.textContent && el.textContent.length >= 80) {
        expect(el.className).toContain("[overflow-wrap:anywhere]");
      }
    }
  });
});

const AE_NOT_NOW = "Not now, nothing is sent";

describe("AeAnsweredAsk", () => {
  it("folds to one line that never says sent", () => {
    const card = aeAskCardOf(askSchema(undefined, { session: true }))!;
    render(
      <AeAnsweredAsk
        card={card}
        response={{ action: "accept", content: { choice: "Upload now" } }}
      />,
    );
    const line = screen.getByTestId("ae-ask-answered");
    expect(line.textContent).toContain('You picked "Upload now"');
    expect(line.textContent?.toLowerCase()).not.toContain("sent");
  });
});

describe("AeAskCard reading (2026-12-01)", () => {
  const withReading = (reading: string) =>
    draw(askSchema(undefined, { walk: true, session: true, extra: { reading } }));

  it("draws a markdown table in the Read first box", () => {
    withReading("| a | b |\n|---|---|\n| 1 | 2 |");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.getAttribute("aria-label")).toBe("Read first");
    expect(box.querySelector("table")).not.toBeNull();
  });

  it("runs no script and keeps no event handler", () => {
    withReading('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">');
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.querySelector("script")).toBeNull();
    expect(box.querySelector("[onerror]")).toBeNull();
  });

  it.each(["https://e.example/p.png", "data:image/png;base64,AA", "/v1/x", "out/sheet.png"])(
    "fetches no image from %s",
    (src) => {
      withReading(`![x](${src})`);
      const box = screen.getByTestId("ask-user-question-reading");
      expect(box.querySelector(`img[src="${src}"]`)).toBeNull();
    },
  );

  it("still sends exactly the tile's value", () => {
    const { card, onChoose } = withReading("Read me");
    fireEvent.click(screen.getByRole("button", { name: card.choices[0].value }));
    expect(onChoose).toHaveBeenCalledWith({ choice: card.choices[0].value });
  });

  it("clips instead of hiding overflow, so the jump pill can float", () => {
    withReading("x");
    const root = screen.getByTestId("ae-ask-card");
    expect(root.className).toContain("overflow-clip");
    expect(root.className).not.toContain("overflow-hidden");
  });

  it("puts the reveal marker first in the card, hidden", () => {
    const ref = createRef<HTMLSpanElement>();
    const card = aeAskCardOf(askSchema(undefined, { session: true }))!;
    render(
      <MemoryRouter>
        <AeAskCard card={card} onChoose={vi.fn()} revealRef={ref} />
      </MemoryRouter>,
    );
    expect(ref.current?.hidden).toBe(true);
    expect(ref.current?.parentElement?.firstElementChild).toBe(ref.current);
  });

  it("offers the reading again on an answered card", () => {
    const card = aeAskCardOf(
      askSchema(undefined, { session: true, extra: { reading: "Old text" } }),
    )!;
    render(<AeAnsweredAsk card={card} response={{ action: "decline" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Show what you read" }));
    expect(
      screen.getByRole("button", { name: "Hide what you read" }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("Old text");
    cleanup();
    render(
      <AeAnsweredAsk
        card={aeAskCardOf(askSchema(undefined, { session: true }))!}
        response={{ action: "decline" }}
      />,
    );
    expect(screen.queryByRole("button", { name: /what you read/ })).toBeNull();
  });
});
