// Next in a pop-up with several questions brings the next question into view.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jump = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aeJumpToCard", () => ({ aeJumpToCard: jump }));

import { AskUserQuestionForm } from "@/components/blocks/AskUserQuestionForm";
import { aeStepScroll } from "@/hooks/useAeStepIntoView";
import type { ClaudeQuestion } from "@/lib/askUserQuestion";

const q = (question: string): ClaudeQuestion => ({
  question,
  multiSelect: false,
  options: [{ label: "A" }, { label: "B" }],
});
function show(questions: ClaudeQuestion[], chat = true) {
  render(
    <div role={chat ? "log" : undefined}>
      <div data-ae-question="e1" data-testid="card">
        <AskUserQuestionForm questions={questions} onSubmit={vi.fn()} onReject={vi.fn()} />
      </div>
    </div>,
  );
}
type Call = [() => Element | null, { release: boolean }];
const last = () => jump.mock.calls.at(-1) as unknown as Call;

beforeEach(() => void jump.mockClear());
afterEach(cleanup);

describe("stepping through a pop-up's questions", () => {
  it("does nothing when the pop-up opens", () => {
    show([q("One?"), q("Two?")]);
    expect(jump).not.toHaveBeenCalled();
  });

  it("holds the form on every Next and Prev", () => {
    show([q("One?"), q("Two?")]);
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(jump).toHaveBeenCalledTimes(1);
    expect(last()[0]()).toBe(screen.getByTestId("ask-user-question-form"));
    expect(last()[1].release).toBe(true);
    fireEvent.click(screen.getByTestId("ask-user-question-prev"));
    expect(jump).toHaveBeenCalledTimes(2);
  });

  it("leaves the chat's bottom-lock alone from the dock's copy", () => {
    show([q("One?"), q("Two?")], false);
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(last()[1].release).toBe(false);
  });
});

describe("where the question goes", () => {
  const view = { top: 88, bottom: 556 };
  const scroll = (top: number, bottom: number) => aeStepScroll({ question: { top, bottom }, view });

  it("brings the buttons up when the card grew below the view", () => {
    expect(scroll(700, 1080)).toBe(524);
  });

  it("brings the question down when it sits under the header, and leaves one in view alone", () => {
    expect(scroll(20, 400)).toBe(-68);
    expect(scroll(150, 550)).toBe(0);
  });

  it("starts a question taller than the view at its top", () => {
    expect(scroll(300, 900)).toBe(212);
    expect(scroll(88, 688)).toBe(0);
  });
});
