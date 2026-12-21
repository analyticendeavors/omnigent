import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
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

describe("AeAskCard typed answer (2026-12-21)", () => {
  function Keys() {
    useAeCardKeys();
    return null;
  }
  const drawTyped = () => {
    const onChoose = vi.fn();
    const onSend = vi.fn();
    const card = aeAskCardOf(askSchema(undefined, { walk: true, session: true, typed: true }))!;
    render(
      <MemoryRouter>
        <Keys />
        <div data-ae-main-chat="">
          <div data-ae-question="elic_ask">
            <AeAskCard card={card} onChoose={onChoose} typed={{ mode: "answer", onSend }} />
          </div>
        </div>
      </MemoryRouter>,
    );
    const box = screen.getByTestId<HTMLTextAreaElement>("ae-typed-answer-box");
    return { card, onChoose, onSend, box };
  };
  const tile = () => screen.getByRole<HTMLButtonElement>("button", { name: "Upload now" });

  it("draws the reply box under the tiles, above the footer, only when typed", () => {
    const { box, card } = drawTyped();
    expect(box.placeholder).toBe("Or type your own answer…");
    const after = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(tile(), box)).toBe(true);
    expect(after(box, screen.getByRole("button", { name: card.stop!.value }))).toBe(true);
    cleanup();
    draw();
    expect(screen.queryByTestId("ae-typed-answer")).toBeNull();
  });

  it("sends typed words once and then takes no tile", () => {
    const { box, onSend, onChoose, card } = drawTyped();
    fireEvent.change(box, { target: { value: "  Hold until Friday " } });
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    fireEvent.click(tile());
    fireEvent.click(screen.getByRole("button", { name: card.stop!.value }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("Hold until Friday");
    expect(onChoose).not.toHaveBeenCalled();
    expect(box.disabled).toBe(true);
    expect(tile().disabled).toBe(true);
  });

  it("closes the box once a tile is picked", () => {
    const { box, onSend, onChoose } = drawTyped();
    fireEvent.change(box, { target: { value: "Hold" } });
    fireEvent.click(tile());
    expect(onChoose).toHaveBeenCalledWith({ choice: "Upload now" });
    expect(box.disabled).toBe(true);
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("answers a digit on the page, never one typed in the box, and Enter there picks no tile", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // jsdom has no layout: every element counts as in view.
    const rect = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ top: 10, bottom: 50 } as DOMRect);
    try {
      const { box, onChoose, onSend } = drawTyped();
      vi.advanceTimersByTime(700); // past the window in which a new card takes no key
      box.focus();
      fireEvent.keyDown(box, { key: "2" });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onChoose).not.toHaveBeenCalled();
      expect(onSend).not.toHaveBeenCalled();
      box.blur();
      // The same key outside the box does pick, so the keys were live above.
      fireEvent.keyDown(document.body, { key: "2" });
      expect(onChoose).toHaveBeenCalledWith({ choice: "Upload now" });
    } finally {
      rect.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shows the typed line on the answered card", () => {
    const card = aeAskCardOf(askSchema(undefined, { session: true, typed: true }))!;
    render(
      <AeAnsweredAsk
        card={card}
        response={{ action: "accept", content: { typed_answer: "Hold until Friday" } }}
      />,
    );
    const line = screen.getByTestId("ae-ask-answered");
    expect(line.textContent).toContain("You typed: Hold until Friday");
    expect(line.dataset.kind).toBe("pick");
  });
});
