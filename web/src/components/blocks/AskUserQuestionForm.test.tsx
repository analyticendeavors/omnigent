import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeQuestion } from "@/lib/askUserQuestion";
import { AskUserQuestionForm } from "./AskUserQuestionForm";

afterEach(cleanup);

const FIRST =
  "Two changes:\n\n| # | Fix |\n|---|---|\n| 1 | Typo |\n\nQuestion: Which should apply?";

const QUESTIONS: ClaudeQuestion[] = [
  {
    question: FIRST,
    multiSelect: false,
    options: [{ label: "Both (Recommended)", description: "1 and 2." }, { label: "Neither" }],
  },
  { question: "Which extras?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] },
];

const draw = (questions = QUESTIONS) => {
  const onSubmit = vi.fn();
  render(<AskUserQuestionForm questions={questions} onSubmit={onSubmit} onReject={vi.fn()} />);
  return onSubmit;
};

describe("AskUserQuestionForm reading and tiles", () => {
  it("draws the reading above the question and shows only the question part", () => {
    draw();
    const block = screen.getByTestId("ask-user-question-reading");
    expect(block.textContent).toContain("Read first");
    expect(block.querySelector("table")).not.toBeNull();
    expect(
      screen.getByTestId("ask-user-question-section").querySelector("legend")?.textContent,
    ).toBe("Which should apply?");
  });

  it("flows the reading at full height, with no table toolbar and labelled cells (2026-12-01)", () => {
    draw();
    const block = screen.getByTestId("ask-user-question-reading");
    // No scroll box of its own: the chat is the only scroller.
    expect(block.className).not.toMatch(/max-h|overflow-auto/);
    expect(block.hasAttribute("tabindex")).toBe(false);
    expect(block.querySelector('[title="View fullscreen"]')).toBeNull();
    const table = block.querySelector("table")!;
    // Two columns: the header row is the first label and value pair on a narrow card.
    expect(table.hasAttribute("data-ae-pairs")).toBe(true);
    const cells = Array.from(table.querySelectorAll("tbody td"), (td) =>
      td.getAttribute("data-ae-label"),
    );
    expect(cells).toEqual(["#", "Fix"]);
    expect(table.getAttribute("role")).toBe("table");
    expect(table.querySelector("thead th")?.getAttribute("role")).toBe("columnheader");
    expect(table.querySelector("tbody td")?.getAttribute("role")).toBe("cell");
  });

  it("ignores a stale first entry in a batch: the target's geometry decides (2026-12-02)", () => {
    let cb!: IntersectionObserverCallback;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(c: IntersectionObserverCallback) {
          cb = c;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
      run();
      return 1;
    });
    try {
      draw();
      const el = screen.getByTestId("ask-user-question-progress").parentElement as HTMLElement;
      el.getBoundingClientRect = () => ({ top: 300 }) as DOMRect;
      act(() =>
        cb(
          [
            { isIntersecting: false, boundingClientRect: { top: 900 } },
            { isIntersecting: true, boundingClientRect: { top: 300 } },
          ] as IntersectionObserverEntry[],
          {} as IntersectionObserver,
        ),
      );
      expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers a jump to the question while it is below the screen (2026-12-01)", () => {
    const observers: { cb: IntersectionObserverCallback; el?: Element }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        cb: IntersectionObserverCallback;
        constructor(cb: IntersectionObserverCallback) {
          this.cb = cb;
          observers.push({ cb });
        }
        observe(el: Element) {
          observers.at(-1)!.el = el;
        }
        disconnect() {}
      },
    );
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
      run();
      return 1;
    });
    try {
      draw();
      expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
      const { cb, el } = observers.at(-1)!;
      expect(el).toBe(screen.getByTestId("ask-user-question-progress").parentElement);
      // The pill reads geometry (2026-12-02); the observer entry is only a trigger.
      const report = (isIntersecting: boolean, top: number) => {
        (el as HTMLElement).getBoundingClientRect = () => ({ top }) as DOMRect;
        return act(() =>
          cb(
            [{ isIntersecting, boundingClientRect: { top } } as IntersectionObserverEntry],
            {} as IntersectionObserver,
          ),
        );
      };
      report(false, 900);
      const jump = screen.getByTestId("ask-user-question-jump");
      expect(jump.textContent).toBe("Jump to the question");
      const scrolled = vi.fn();
      (el as HTMLElement).scrollIntoView = scrolled;
      fireEvent.click(jump);
      expect(scrolled).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });
      report(true, 300);
      expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
      // Scrolled past above: no pill either.
      report(false, -400);
      expect(screen.queryByTestId("ask-user-question-jump")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws no reading block for a question with no marker", () => {
    draw([QUESTIONS[1]!]);
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
  });

  it("keeps the first question's reading on a later question that has none", () => {
    draw();
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("Two changes:");
  });

  it("passes fold to the reading and keeps one reading's open state across Next (2026-12-02)", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      height: 60,
      top: 0,
      bottom: 60,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return new Proxy(style, {
        get: (t, k) => (k === "lineHeight" ? "25.6px" : Reflect.get(t, k)),
      });
    });
    const shared = (q: string): ClaudeQuestion => ({
      question: `${FIRST.split("\n\nQuestion:")[0]}\n\nQuestion: ${q}`,
      multiSelect: false,
      options: [{ label: "A" }, { label: "B" }],
    });
    draw([shared("First?"), shared("Second?")]);
    const toggle = screen.getByTestId("ask-user-question-reading-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("radio", { name: "A" }));
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(
      screen.getByTestId("ask-user-question-reading-toggle").getAttribute("aria-expanded"),
    ).toBe("true");
    vi.restoreAllMocks();
  });

  it("tags the recommended choice and submits the original keys and labels", () => {
    const onSubmit = draw();
    expect(screen.getByText("Recommended")).toBeDefined();
    expect(screen.queryByText("Both (Recommended)")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Both/ }));
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    fireEvent.click(screen.getByRole("checkbox", { name: "A" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "B" }));
    fireEvent.click(screen.getByTestId("ask-user-question-submit"));
    expect(onSubmit).toHaveBeenCalledWith({
      [FIRST]: "Both (Recommended)",
      "Which extras?": ["A", "B"],
    });
  });
});

describe("AskUserQuestionForm explain more", () => {
  it("is hidden unless onExplainMore is passed", () => {
    draw();
    expect(screen.queryByTestId("ask-user-question-explain-more")).toBeNull();
  });

  it("sits just before Cancel and calls onExplainMore once", () => {
    const onExplainMore = vi.fn();
    const onReject = vi.fn();
    render(
      <AskUserQuestionForm
        questions={QUESTIONS}
        onSubmit={vi.fn()}
        onReject={onReject}
        onExplainMore={onExplainMore}
      />,
    );
    const button = screen.getByRole("button", { name: "Explain more" });
    expect(button.nextElementSibling).toBe(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.click(button);
    expect(onExplainMore).toHaveBeenCalledTimes(1);
    expect(onReject).not.toHaveBeenCalled();
  });
});

describe("AskUserQuestionForm details inside choices", () => {
  const WITH_DETAILS = (multiSelect: boolean): ClaudeQuestion[] => [
    {
      question: "Which fix?",
      multiSelect,
      options: [
        { label: "Rename", description: "Rename the column.\n\n| a | b |\n|---|---|\n| 1 | 2 |" },
        { label: "Skip", description: "Skip the sheet." },
      ],
    },
    { question: "Next one?", multiSelect: false, options: [{ label: "A" }, { label: "B" }] },
  ];
  const panels = () => screen.queryAllByTestId("ask-user-question-option-details");

  it("shows the summary and a Details button only on the choice that has details", () => {
    draw(WITH_DETAILS(false));
    expect(screen.getByText("Rename the column.")).toBeDefined();
    expect(screen.queryByText(/Skip the sheet/)).not.toBeNull();
    expect(screen.getAllByRole("button", { name: /^Details for/ })).toHaveLength(1);
    expect(panels()).toHaveLength(0);
  });

  it("opens a picked choice's details in a single-select question, and Details never picks", () => {
    draw(WITH_DETAILS(false));
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    expect(panels()).toHaveLength(1);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Rename/ }).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    expect(panels()).toHaveLength(1);
  });

  it("does not open details on a pick in a multi-select question", () => {
    draw(WITH_DETAILS(true));
    fireEvent.click(screen.getByRole("checkbox", { name: /Rename/ }));
    expect(panels()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    expect(panels()).toHaveLength(1);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Rename/ }).checked).toBe(true);
  });

  it("starts the tiles shut again after Next and Prev", () => {
    draw(WITH_DETAILS(false));
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    expect(panels()).toHaveLength(1);
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    fireEvent.click(screen.getByTestId("ask-user-question-prev"));
    expect(panels()).toHaveLength(0);
  });

  it("keeps a description with no line break whole, with no button", () => {
    draw();
    expect(screen.getByText("1 and 2.")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Details/ })).toBeNull();
  });
});
