import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("draws no reading block for a question with no marker", () => {
    draw([QUESTIONS[1]!]);
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
  });

  it("keeps the first question's reading on a later question that has none", () => {
    draw();
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("Two changes:");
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
