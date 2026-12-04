import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("AskUserQuestionForm button row", () => {
  it("puts the custom input and the Cancel button in one row wrapper", () => {
    render(<AskUserQuestionForm questions={QUESTIONS} onSubmit={vi.fn()} onReject={vi.fn()} />);
    const row = screen.getByTestId("ask-user-question-input-row");
    expect(row).toContainElement(screen.getByTestId("ask-user-question-custom-input"));
    expect(row).toContainElement(screen.getByRole("button", { name: /cancel/i }));
  });
});

describe("AskUserQuestionForm focus", () => {
  it("keeps focus on the Next button after it moves to the next question", () => {
    draw([
      ...QUESTIONS,
      { question: "Third?", multiSelect: false, options: [{ label: "X" }, { label: "Y" }] },
    ]);
    const next = screen.getByTestId("ask-user-question-next");
    next.focus();
    fireEvent.click(next);
    expect(screen.getByTestId("ask-user-question-section")).toHaveTextContent("Which extras?");
    expect(document.activeElement).toBe(screen.getByTestId("ask-user-question-next"));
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

  it("opens details only from the Details button in a single-select question, and Details never picks", () => {
    draw(WITH_DETAILS(false));
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    expect(panels()).toHaveLength(1);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Rename/ }).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    expect(panels()).toHaveLength(0);
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    expect(panels()).toHaveLength(0);
    const toggle = screen.getByRole("button", { name: "Details for Rename" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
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
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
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

describe("AskUserQuestionForm one tap", () => {
  const ONE: ClaudeQuestion[] = [
    {
      id: "fix",
      question: "How should it be fixed?",
      multiSelect: false,
      options: [
        { label: "Rename (Recommended)", description: "Rename the column." },
        { label: "Skip" },
      ],
    },
  ];
  const DETAILED: ClaudeQuestion[] = [
    {
      id: "fix",
      question: "How should it be fixed?",
      multiSelect: false,
      options: [
        { label: "Rename", description: "Rename the column.\n\n- one\n- two" },
        { label: "Skip", description: "Skip the sheet." },
      ],
    },
  ];
  let resize: (height: number) => void = () => undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          resize = (height) =>
            cb([{ contentRect: { height } } as ResizeObserverEntry], this as ResizeObserver);
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const armed = () => act(() => void vi.advanceTimersByTime(600));

  it("mode A: tiles are buttons, one tap sends once with {key: label}, a second does nothing", () => {
    const onSubmit = draw(ONE);
    armed();
    expect(screen.queryAllByRole("radio")).toHaveLength(1); // only the Other row
    const tile = screen.getByRole("button", { name: /Rename/ });
    fireEvent.click(tile);
    fireEvent.click(tile);
    fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Rename (Recommended)" });
    expect(tile.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Skip/ }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /cancel/i }).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Answer sent: Rename (Recommended)");
  });

  it("mode A: arrow keys do not send, and the summary describes the button", () => {
    const onSubmit = draw(ONE);
    armed();
    const tile = screen.getByRole("button", { name: /Rename/ });
    fireEvent.keyDown(tile, { key: "ArrowDown" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(tile.getAttribute("aria-describedby")).not.toBeNull();
  });

  it("mode A: a tap in the first 500 ms is dropped, one after is sent", () => {
    const onSubmit = draw(ONE);
    act(() => void vi.advanceTimersByTime(100));
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(500));
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("mode A: a tap within 300 ms of a height change is dropped", () => {
    const onSubmit = draw(ONE);
    armed();
    act(() => resize(100));
    act(() => resize(160));
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(150));
    fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Skip" });
  });

  it("mode A: Other shows the text box and Submit, and Submit is hidden until then; Prev is hidden", () => {
    const onSubmit = draw(ONE);
    armed();
    expect(screen.queryByTestId("ask-user-question-submit")).toBeNull();
    expect(screen.queryByTestId("ask-user-question-prev")).toBeNull();
    fireEvent.click(screen.getByTestId("ask-user-question-custom-toggle"));
    fireEvent.change(screen.getByTestId("ask-user-question-custom-input"), {
      target: { value: "Something else" },
    });
    fireEvent.click(screen.getByTestId("ask-user-question-submit"));
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Something else" });
  });

  it("mode B: the first tap picks without opening details or sending; Send is in the picked tile only", () => {
    const onSubmit = draw(DETAILED);
    armed();
    expect(screen.queryByTestId("ask-user-question-send")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId("ask-user-question-option-details")).toHaveLength(0);
    const sends = screen.getAllByTestId("ask-user-question-send");
    expect(sends).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Rename/ }).closest("[data-recommended]")).toBe(
      sends[0]!.closest("[data-recommended]"),
    );
    fireEvent.click(sends[0]!);
    fireEvent.click(sends[0]!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Rename" });
  });

  it("mode B: a tap before the guard opens is dropped; pressing Details neither picks nor shows Send", () => {
    const onSubmit = draw(DETAILED);
    fireEvent.click(screen.getByRole("button", { name: "Details for Rename" }));
    expect(screen.queryByTestId("ask-user-question-send")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Skip/ }));
    fireEvent.click(screen.getByTestId("ask-user-question-send"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ask-user-question-prev")).toBeNull();
  });

  it("mode A: the tile's name is the choice label alone and the summary is its description", () => {
    draw(ONE);
    armed();
    const tile = screen.getByRole("button", { name: "Rename (Recommended)" });
    expect(tile.getAttribute("aria-label")).toBe("Rename (Recommended)");
    const described = tile.getAttribute("aria-describedby")!;
    expect(document.getElementById(described)?.textContent).toBe("Rename the column.");
  });

  it("a choice with a preview and no details is mode B: radios, no one-tap button", () => {
    const onSubmit = draw([
      {
        id: "fix",
        question: "Which layout?",
        multiSelect: false,
        options: [
          { label: "Two-pane", description: "Side by side", preview: "[a] | [b]" },
          { label: "Single", description: "One pane" },
        ],
      },
    ]);
    armed();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    fireEvent.click(screen.getByRole("radio", { name: /Two-pane/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId("ask-user-question-previews")).toBeDefined();
    expect(screen.getByTestId("ask-user-question-send")).toBeDefined();
  });

  it("mode B: a height change after the pick drops a Send at 200 ms and sends at 350 ms", () => {
    const onSubmit = draw(DETAILED);
    armed();
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    act(() => resize(100));
    act(() => resize(300));
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.click(screen.getByTestId("ask-user-question-send"));
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(150));
    fireEvent.click(screen.getByTestId("ask-user-question-send"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Rename" });
  });

  it("mode B: once sent, the radios are disabled and the Send button is aria-disabled", () => {
    draw(DETAILED);
    armed();
    fireEvent.click(screen.getByRole("radio", { name: /Rename/ }));
    fireEvent.click(screen.getByTestId("ask-user-question-send"));
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Skip/ }).disabled).toBe(true);
    expect(screen.getByTestId("ask-user-question-send").getAttribute("aria-disabled")).toBe("true");
  });

  it("a resetSignal change after a send makes the tiles and Cancel live again", () => {
    const onSubmit = vi.fn();
    const props = { questions: ONE, onSubmit, onReject: vi.fn() };
    const view = render(<AskUserQuestionForm {...props} resetSignal={0} />);
    armed();
    fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /cancel/i }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Rename/ }).disabled).toBe(true);
    view.rerender(<AskUserQuestionForm {...props} resetSignal={1} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /cancel/i }).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Rename/ }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith({ fix: "Rename (Recommended)" });
  });

  it("keeps radios, checkboxes, Submit and Prev for several questions and for multi-select", () => {
    draw();
    const types = () =>
      Array.from(
        screen.getByTestId("ask-user-question-section").querySelectorAll("input"),
        (el) => el.type,
      );
    expect(types()).toEqual(["radio", "radio", "radio"]);
    expect(screen.getByTestId("ask-user-question-prev")).toBeDefined();
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(types()).toEqual(["checkbox", "checkbox", "checkbox"]);
    expect(screen.getByTestId("ask-user-question-submit")).toBeDefined();
    cleanup();
    draw([{ question: "Which?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] }]);
    expect(types()).toEqual(["checkbox", "checkbox", "checkbox"]);
    expect(screen.getByTestId("ask-user-question-submit")).toBeDefined();
    expect(screen.queryByTestId("ask-user-question-send")).toBeNull();
  });
});

describe("AskUserQuestionForm question changes (2026-12-03)", () => {
  const TWO: ClaudeQuestion[] = [
    {
      question: "Which layout?",
      multiSelect: false,
      options: [
        { label: "Two-pane", description: "Side by side", preview: "[a] | [b]" },
        { label: "Single", description: "One pane" },
        { label: "Grid", description: "Four panes", preview: "[a][b]\n[c][d]" },
      ],
    },
    {
      question: "Which theme?",
      multiSelect: false,
      options: [{ label: "Dark", preview: "#000" }, { label: "Light" }],
    },
  ];
  const tiles = () =>
    screen
      .getAllByRole<HTMLInputElement>("radio")
      .filter((r) => r.type === "radio" && !r.id.endsWith("__custom"));
  const checked = () => screen.getAllByRole<HTMLInputElement>("radio").filter((r) => r.checked);
  const next = () => fireEvent.click(screen.getByTestId("ask-user-question-next"));
  const prev = () => fireEvent.click(screen.getByTestId("ask-user-question-prev"));
  const toggle = () => screen.getByTestId("ask-user-question-preview-toggle");
  const pres = () => screen.getByTestId("ask-user-question-previews").querySelectorAll("pre");

  it("draws only the current question's tiles, with one checked, after Next and Prev", () => {
    draw(TWO);
    const picks = ["Single", "Light", "Two-pane", "Dark", "Grid"];
    const counts = [3, 2, 3, 2, 3];
    picks.forEach((label, at) => {
      if (at > 0) (at % 2 ? next : prev)();
      expect(tiles()).toHaveLength(counts[at]!);
      fireEvent.click(screen.getByRole("radio", { name: new RegExp(label) }));
      expect(tiles()).toHaveLength(counts[at]!);
      expect(checked()).toHaveLength(1);
      expect(checked()[0]!.id).toContain(label);
    });
    next();
    expect(tiles()).toHaveLength(2);
    expect(checked()).toHaveLength(1);
    expect(checked()[0]!.id).toContain("Dark");
  });

  it("folds a picked choice's preview behind a toggle, closed at first", () => {
    draw(TWO);
    expect(screen.queryByTestId("ask-user-question-previews")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Two-pane/ }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toBe("Show preview");
    expect(pres()).toHaveLength(0);
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!);
    expect(panel).not.toBeNull();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().textContent).toBe("Hide preview");
    expect(pres()).toHaveLength(1);
    expect(pres()[0]!.textContent).toBe("[a] | [b]");
    fireEvent.click(toggle());
    expect(pres()).toHaveLength(0);
  });

  it("folds the preview again when the pick or the question changes", () => {
    draw(TWO);
    fireEvent.click(screen.getByRole("radio", { name: /Two-pane/ }));
    fireEvent.click(toggle());
    expect(pres()).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: /Grid/ }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(pres()).toHaveLength(0);
    fireEvent.click(toggle());
    expect(pres()[0]!.textContent).toBe("[a][b]\n[c][d]");
    next();
    fireEvent.click(screen.getByRole("radio", { name: /Dark/ }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(pres()).toHaveLength(0);
    prev();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(pres()).toHaveLength(0);
  });

  it.each(["Single", "Grid"])("stays folded after a pick of %s and back (2026-12-03)", (other) => {
    draw(TWO);
    fireEvent.click(screen.getByRole("radio", { name: /Two-pane/ }));
    fireEvent.click(toggle());
    expect(pres()).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(other) }));
    fireEvent.click(screen.getByRole("radio", { name: /Two-pane/ }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(pres()).toHaveLength(0);
  });

  it("stays folded after a multi-select untick and tick again (2026-12-03)", () => {
    draw([
      {
        question: "Which panes?",
        multiSelect: true,
        options: [
          { label: "Left", preview: "[L]" },
          { label: "Right", preview: "[R]" },
        ],
      },
    ]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Left/ }));
    fireEvent.click(toggle());
    expect(pres()).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox", { name: /Left/ }));
    expect(screen.queryByTestId("ask-user-question-previews")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Left/ }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(pres()).toHaveLength(0);
  });
});
