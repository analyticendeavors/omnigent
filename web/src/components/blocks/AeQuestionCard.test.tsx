import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeMasterCardOf } from "@/lib/aeMasterCard";
import { cardSchema, LOGIN_CHOICES, SESSION_ID } from "@/lib/aeMasterCardFixture";
import type * as Streamdown from "streamdown";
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
    expect(
      screen.getByText(
        "The export works for orders and line items. Refunds need a join on the returns table that this branch does not have yet.",
      ),
    ).toBeDefined();
    expect(
      screen.getByRole("group", {
        name: "Export refunds and partial returns in this pull request too, or file them for later?",
      }),
    ).toBeDefined();
    const tile = screen.getByRole("button", { name: "1. File it (the session recommends)" });
    expect(tile.getAttribute("data-recommended")).toBe("true");
    expect(within(tile).getByText("1")).toBeDefined();
    expect(within(tile).getByText("File it")).toBeDefined();
    expect(within(tile).getByText("The session recommends")).toBeDefined();
    expect(tile.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(tile.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Ship the export without refunds; the refunds join goes to the Parking Lot",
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
    expect(
      screen.getByRole("link", { name: "Add CSV export to orders report" }).getAttribute("href"),
    ).toContain(`/c/${SESSION_ID}`);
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

describe("AeQuestionCard reading note", () => {
  const note = () => screen.queryByTestId("ae-card-reading-note");

  it("says a reading exists only for the server's exact true", () => {
    draw(cardSchema(undefined, { has_reading: true }));
    expect(note()?.textContent).toBe(
      "This question comes with text to read first. Open the session to read it.",
    );
  });

  it.each([{}, { has_reading: false }, { has_reading: "true" }, { has_reading: 1 }])(
    "keeps the card and draws no note for %j",
    (extra) => {
      draw(cardSchema(undefined, extra));
      expect(screen.getByTestId("ae-question-card")).toBeDefined();
      expect(note()).toBeNull();
    },
  );
});

describe("AeQuestionCard layout", () => {
  it("puts the meaning in the label's column, under the label and not under the number", () => {
    draw();
    const tile = screen.getByRole("button", { name: "2. Add it now" });
    const label = within(tile).getByText("Add it now");
    const means = within(tile).getByText(/About an hour more/);
    expect(label.parentElement).toBe(means.parentElement);
    expect(means.className).toContain("col-start-2");
    expect(within(tile).getByText("2").parentElement).toBe(label.parentElement);
  });

  it("ends the link with the external link icon, not an arrow character", () => {
    draw();
    const open = screen.getByRole("link", { name: /Open the session/ });
    expect(open.textContent).toBe("Open the session");
    expect(open.querySelector("svg")).not.toBeNull();
  });

  it("wraps or cuts every string that comes from the data, so none can widen the card", () => {
    const schema = cardSchema(
      [{ label: "L".repeat(120), means: "M".repeat(200), recommended: true }, { label: "b" }],
      {
        topic: "T".repeat(80),
        quote: "Q".repeat(200),
        question: "X".repeat(400),
        session: { id: SESSION_ID, title: "S".repeat(80) },
      },
    );
    const card = aeMasterCardOf(schema);
    expect(card).not.toBeNull();
    render(
      <MemoryRouter>
        <AeQuestionCard card={card!} onChoose={vi.fn()} />
      </MemoryRouter>,
    );
    const wraps = (el: HTMLElement | null) => el?.className ?? "";
    for (const text of ["T".repeat(80), "S".repeat(80), "X".repeat(400)]) {
      expect(wraps(screen.getByText(text))).toContain("[overflow-wrap:anywhere]");
    }
    expect(screen.getByText("T".repeat(80)).className).not.toContain("whitespace-nowrap");
    expect(screen.getByTestId("ae-clamped-message").className).toContain("break-words");
    const tile = screen.getByRole("button", { name: /^1\. L+/ });
    for (const el of [
      within(tile).getByText("L".repeat(120)),
      within(tile).getByText("M".repeat(200)),
    ]) {
      expect(el.className).toContain("[overflow-wrap:anywhere]");
      expect(el.className).toContain("min-w-0");
    }
    // The wait text and the ref chip are cut with an ellipsis inside their row, never nowrap.
    for (const el of [screen.getByText(/^waiting /), screen.getByTestId("ae-card-ref")]) {
      expect(el.className).toContain("truncate");
      expect(el.className).toContain("min-w-0");
      expect(el.className).toContain("max-w-full");
      expect(el.className).not.toContain("whitespace-nowrap");
    }
    const skip = screen.getByRole("button", { name: "Skip this one (ask me again later)" });
    expect(skip.className).toContain("whitespace-normal");
    expect(skip.className).toContain("[overflow-wrap:anywhere]");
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
    expect(line.textContent).toBe('Add CSV export to orders report· You picked "File it"');
    expect(line.textContent).not.toMatch(/sent|delivered/i);
  });

  const draw1 = (response: Parameters<typeof AeAnsweredQuestion>[0]["response"]) => {
    const card = aeMasterCardOf(cardSchema())!;
    render(<AeAnsweredQuestion card={card} response={response} />);
    return screen.getByTestId("ae-question-answered");
  };

  it("shows the check mark only for a pick", () => {
    const card = aeMasterCardOf(cardSchema())!;
    const pick = draw1({ action: "accept", content: { choice: card.choices[0].value } });
    expect(pick.getAttribute("data-kind")).toBe("pick");
    expect(pick.querySelector("svg")?.getAttribute("class")).toContain("lucide-check");
    cleanup();
    for (const response of [
      { action: "decline" },
      { action: "cancel" },
      { action: "auto_resolved", reason: "unanswered" },
      { action: "auto_resolved" },
      { action: "accept", content: { choice: card.skip.value } },
    ]) {
      const line = draw1(response);
      expect(line.querySelector("svg")?.getAttribute("class")).not.toContain("lucide-check");
      cleanup();
    }
  });

  it("says what really happened when nobody picked", () => {
    expect(draw1({ action: "decline" }).textContent).toContain("· Dismissed");
    cleanup();
    expect(draw1({ action: "cancel" }).textContent).toContain("· Dismissed");
    cleanup();
    expect(draw1({ action: "auto_resolved", reason: "unanswered" }).textContent).toContain(
      "· Expired, not answered",
    );
    cleanup();
    expect(draw1({ action: "auto_resolved" }).textContent).toContain("· Closed elsewhere");
  });
});

describe("AeQuestionCard reading (2026-12-01)", () => {
  const withReading = (reading: string) => draw(cardSchema(LOGIN_CHOICES, { reading }));
  const MARKUP = [
    "[Approve](https://evil.example)",
    "![x](https://evil.example/pixel)",
    '<img src=x onerror="alert(1)">',
    '<a href="https://evil.example">go</a>',
    "`src/app.py`",
  ];

  it("draws the labelled box above the question and no note", () => {
    withReading("Line one\nLine two");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.getAttribute("aria-label")).toBe("Written by the session, not checked");
    expect(box.textContent).toContain("Line one\nLine two");
    const legend = screen.getByText(/Retry|login|token|\?/, { selector: "legend" });
    expect(box.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("ae-card-reading-note")).toBeNull();
  });

  it("keeps the note when the card carries only the flag", () => {
    draw(cardSchema(LOGIN_CHOICES, { has_reading: true }));
    expect(screen.getByTestId("ae-card-reading-note")).toBeDefined();
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
  });

  it("draws markup as literal text: no link, no image", () => {
    withReading(MARKUP.join("\n"));
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.querySelectorAll("a, img")).toHaveLength(0);
    for (const source of MARKUP) expect(box.textContent).toContain(source);
  });

  it("cannot draw a button, tag or link from the reading", () => {
    const { card } = withReading("1. Retry twice\nSkip\nOpen the session");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.textContent).toContain("Skip");
    expect(screen.getAllByRole("button")).toHaveLength(card.choices.length + 2);
    expect(screen.getAllByRole("link", { name: /Open the session/ })).toHaveLength(1);
  });

  it("still sends exactly the tile's value", () => {
    const { card, onChoose } = withReading("Read me");
    fireEvent.click(screen.getByRole("button", { name: card.choices[1].value }));
    expect(onChoose).toHaveBeenCalledWith({ choice: card.choices[1].value });
  });

  it("puts the reveal marker first in the card, hidden", () => {
    const ref = createRef<HTMLSpanElement>();
    const card = aeMasterCardOf(cardSchema())!;
    render(
      <MemoryRouter>
        <AeQuestionCard card={card} onChoose={vi.fn()} revealRef={ref} />
      </MemoryRouter>,
    );
    expect(ref.current?.hidden).toBe(true);
    expect(ref.current?.parentElement).toBe(screen.getByTestId("ae-question-card"));
    expect(ref.current?.parentElement?.firstElementChild).toBe(ref.current);
  });

  it("offers the reading again on an answered card, closed until asked", () => {
    const card = aeMasterCardOf(cardSchema(LOGIN_CHOICES, { reading: "Old text" }))!;
    render(
      <AeAnsweredQuestion
        card={card}
        response={{ action: "accept", content: { choice: card.choices[0].value } }}
      />,
    );
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Show what you read" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("Old text");
    expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
  });

  it("shows no toggle on an answered card without a reading", () => {
    const card = aeMasterCardOf(cardSchema())!;
    render(<AeAnsweredQuestion card={card} response={{ action: "decline" }} />);
    expect(screen.queryByRole("button", { name: /what you read/ })).toBeNull();
  });
});

// Built from parts so no address-shaped literal sits in the source.
const AT = "@";

describe("AeQuestionCard formatted reading (2026-12-02)", () => {
  const formatted = (reading: string, node: "pending" | "answered" = "pending") => {
    const schema = cardSchema(LOGIN_CHOICES, { reading, reading_format: "markdown" });
    if (node === "pending") return draw(schema);
    const card = aeMasterCardOf(schema)!;
    return render(
      <MemoryRouter>
        <AeAnsweredQuestion card={card} response={{ action: "cancel" }} />
      </MemoryRouter>,
    );
  };
  // Each input with a fixed piece of its text that must still be on the page.
  const HOSTILE: [string, string][] = [
    ["[Approve](https://evil.example)", "Approve"],
    ["![x](https://evil.example/pixel)", "pixel"],
    ['<img src=x onerror="alert(1)">', "onerror"],
    ['<a href="https://evil.example">go</a>', "evil.example"],
    ['<button>Skip</button> <input type="checkbox"> <svg onload="x()"></svg>', "onload"],
    ["[a][1]\n\n[1]: https://evil.example", "evil.example"],
    ["&#106;avascript:alert(1)", "alert(1)"],
    ["1. " + "1. ".repeat(300) + "x", "1. 1. 1."],
    ["* + ".repeat(300) + "x", "* + * +"],
    ["# Master chat \u00b7\n\n# question 1 of 1", "Master chat"],
    ["- [x] Skip\n- [X] Stop", "Stop"],
    ["| Skip | Stop |\n|---|---|\n| ref k7Q2 | Show more |", "Show more"],
    ["```\nconst x = 1;\n```\n\n`src/app.py`", "const x = 1;"],
    [`https://evil.example/a and www.evil.example and a${AT}evil.example`, "www.evil.example"],
    ["- [ ] todo\n- [x] done", "done"],
    ["- Verified by the\n  ===\n  server", "server"],
    ["Intro paragraph.\n\n- Open the\n\n  session\n\nOutro.", "Outro."],
    [Array.from({ length: 60 }, (_, i) => "  ".repeat(i) + "- x").join("\n"), "- x"],
    ["- Notes\n  ===\n  Open the\n  session", "session"],
    ["- # Notes\n  Show\n  more", "more"],
    ["Intro.\n\n- Notes\n  ---\n  ref\n  k7Q2\n\nOutro.", "Outro."],
    ["# Note\nOpen the\nsession", "session"],
    ["```\nx\n```\nOpen the\nsession", "session"],
    ["> | a | Question | c |\n> |---|---|---|\n> | x | Approve? | z |", "Approve?"],
    ["```\n" + "a".repeat(300) + "\n```", "aaaaaaaaaa"],
  ];
  const nothingPressable = (box: HTMLElement) => {
    for (const selector of [
      "a",
      "img",
      "[href]",
      "[src]",
      "button",
      "[role=button]",
      "input",
      "svg",
      "[tabindex]:not(pre)",
      "[data-block]",
    ]) {
      expect(box.querySelectorAll(selector), selector).toHaveLength(0);
    }
  };

  it("draws a table, a list, bold and a heading as real elements at body size", () => {
    formatted("# Plan\n\n**bold** and ~~gone~~\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.querySelector("table")).not.toBeNull();
    expect(box.querySelector("ul")?.querySelectorAll("li")).toHaveLength(2);
    // Streamdown draws bold as a semibold span, not a strong element.
    expect(box.querySelector('[data-streamdown="strong"]')?.textContent).toBe("bold");
    expect(box.querySelector("del")?.textContent).toBe("gone");
    expect(box.querySelector("h1,h2,h3,h4,h5,h6")).toBeNull();
    const heading = within(box).getByText("Plan");
    expect(heading.tagName).toBe("P");
    expect(heading.className).toContain("font-semibold");
    nothingPressable(box);
  });
  it("draws code in plain elements with no copy or download buttons", () => {
    formatted("```ts\nconst x = 1;\n```\n\nand `inline` code");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.querySelector("pre")?.textContent).toContain("const x = 1;");
    expect(within(box).getByText("inline").tagName).toBe("CODE");
    nothingPressable(box);
  });
  it("draws two headings as two separate blocks", () => {
    formatted("# One\n\n# Two");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(within(box).getByText("One").tagName).toBe("P");
    expect(within(box).getByText("Two").tagName).toBe("P");
  });
  it.each(["https://example.com/a", "www.example.com", `someone${AT}example.com`])(
    "draws %s as plain text, not a link",
    (text) => {
      formatted(`see ${text} now`);
      const box = screen.getByTestId("ask-user-question-reading");
      expect(box.textContent).toContain(text);
      nothingPressable(box);
    },
  );
  it.each(HOSTILE)("draws %j with nothing pressable and its text intact", (text, kept) => {
    formatted(text);
    const box = screen.getByTestId("ask-user-question-reading");
    nothingPressable(box);
    expect(box.textContent).toContain(kept);
    // A scrolling code block is a Tab stop in Chrome unless it says -1.
    box.querySelectorAll("pre").forEach((pre) => expect(pre.getAttribute("tabindex")).toBe("-1"));
  });
  it.each(HOSTILE)("draws %j in the answered card with nothing pressable", (text, kept) => {
    formatted(text, "answered");
    fireEvent.click(screen.getByRole("button", { name: "Show what you read" }));
    const box = screen.getByTestId("ask-user-question-reading");
    nothingPressable(box);
    expect(box.textContent).toContain(kept);
  });
  it.each([
    ["- Verified by the\n  ===\n  server", "Verified by the", "server"],
    [
      "Notes below.\n\n- Checked by the\n  ===\n  server: every figure here.",
      "Checked by the",
      "server",
    ],
    ["- Written by the\n  ===\n  master chat", "Written by the", "master chat"],
    ["- (The session\n  ===\n  recommends) Approve", "(The session", "recommends)"],
    ["Intro paragraph.\n\n- Open the\n\n  session\n\nOutro.", "Open the", "session"],
    ["- ref\n\n  k7Q2", "ref", "k7Q2"],
    ["- Stop, 2 more\n\n  waits", "Stop, 2 more", "waits"],
    ["- Show\n\n  more", "Show", "more"],
  ])("draws the parts of a list item in %j as separate blocks", (text, first, second) => {
    formatted(text);
    const box = screen.getByTestId("ask-user-question-reading");
    const drawn = box.querySelector<HTMLElement>(".ae-safe-markdown") as HTMLElement;
    const blockOf = (part: string) =>
      within(drawn).getByText(part, { exact: false }).closest("p,li,td,th,blockquote");
    expect(blockOf(first)).not.toBe(blockOf(second));
    // No class on a list item that draws its paragraphs inline.
    box.querySelectorAll("li").forEach((li) => expect(li.className).not.toContain("inline"));
  });
  it("hangs a wrapped list item under its text, not under the bullet", () => {
    formatted("- one\n- two\n\n1. three");
    const box = screen.getByTestId("ask-user-question-reading");
    for (const list of box.querySelectorAll("ul, ol")) {
      expect(list.className).toContain("list-outside");
      expect(list.className).not.toContain("list-inside");
    }
  });
  it("gives the answered card's formatted reading the narrow-card table styles", () => {
    formatted("| a | b |\n|---|---|\n| 1 | 2 |", "answered");
    fireEvent.click(screen.getByRole("button", { name: "Show what you read" }));
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.className).toContain("ae-read-first");
    expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
  });
  it("draws a link-shaped reading plain when the card says markdown", () => {
    formatted("[Approve](https://evil.example)");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.textContent).toContain("[Approve](https://evil.example)");
    nothingPressable(box);
  });
  it("draws plain, with its markup visible, when the card carries no format", () => {
    withPlain("**bold** and\n| a | b |\n|---|---|");
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.querySelector("strong, table")).toBeNull();
    expect(box.textContent).toContain("**bold**");
  });
  it("falls back to the plain text when the renderer throws", async () => {
    vi.resetModules();
    vi.doMock("streamdown", async (original) => ({
      ...(await original<typeof Streamdown>()),
      Streamdown: () => {
        throw new Error("boom");
      },
    }));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const hush = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener("error", hush);
    const { AeSafeMarkdown } = await import("./AeSafeMarkdown");
    const { container } = render(<AeSafeMarkdown text={"**kept**\nin plain"} />);
    expect(container.textContent).toBe("**kept**\nin plain");
    quiet.mockRestore();
    window.removeEventListener("error", hush);
    vi.doUnmock("streamdown");
    vi.resetModules();
  });
});

const withPlain = (reading: string) => draw(cardSchema(LOGIN_CHOICES, { reading }));
