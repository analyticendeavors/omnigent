import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConversationScrollLockContext,
  type ConversationScrollLock,
} from "@/components/ai-elements/conversation";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
import { useChatStore } from "@/store/chatStore";
import { ApprovalCard } from "./ApprovalCard";

// The handoff after an answer, on real cards (2026-12-12): only an answer the card sends
// (an option, Submit, Enter on a picked choice) hands over to the next pending card.

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let scrollIntoView: ReturnType<typeof vi.fn>;
let n = 0;

const QUESTION = {
  questions: [
    {
      question: "Which framework?",
      header: "Framework",
      options: [{ label: "React" }, { label: "Vue" }],
      multiSelect: false,
    },
  ],
};

function Keys() {
  useAeCardKeys();
  return null;
}

function Chat({
  lock,
  first,
  firstStatus,
  next,
}: {
  lock: ConversationScrollLock;
  first: string;
  firstStatus: "pending" | "responded";
  next: string;
}) {
  return (
    <ConversationScrollLockContext.Provider value={lock}>
      <Keys />
      <div data-testid="chat" style={{ overflowY: "auto" }}>
        <div>
          <div data-testid="first">
            <ApprovalCard
              elicitationId={first}
              message="Which framework?"
              phase="ask_user_question"
              policyName="claude_native_ask_user_question"
              contentPreview=""
              requestedSchema={{}}
              status={firstStatus}
              response={null}
              askUserQuestion={QUESTION}
              conversationId="conv_handoff"
              onSubmit={vi.fn()}
            />
          </div>
          <div data-testid="next">
            <ApprovalCard
              elicitationId={next}
              message="Run the build?"
              phase="tool_call"
              policyName="approve_shell_commands"
              contentPreview="Run the build?"
              requestedSchema={{}}
              status="pending"
              response={null}
              conversationId="conv_handoff"
              onSubmit={vi.fn()}
            />
          </div>
        </div>
      </div>
    </ConversationScrollLockContext.Provider>
  );
}

const runFrame = () =>
  act(() => {
    const due = [...frames.entries()];
    frames.clear();
    for (const [, cb] of due) cb(0);
  });

beforeEach(() => {
  vi.useFakeTimers();
  useChatStore.setState({ conversationId: "conv_handoff", blocks: [] });
  frames = new Map();
  nextFrame = 1;
  scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollIntoView = scrollIntoView as never;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(nextFrame, cb);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  // Every node 900 px tall at the top of a 600 px view.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    top: 0,
    bottom: 900,
    left: 0,
    right: 100,
    width: 100,
    height: 900,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Mounts both cards, lets every watch end, runs `act` on the first card, then marks it answered. */
function answerFirst(actOnFirst: (first: HTMLElement) => void) {
  const [first, next] = [`handoff-first-${n}`, `handoff-next-${n++}`];
  const lock: ConversationScrollLock = {
    stopScroll: vi.fn(),
    scrollToBottom: vi.fn(),
    state: { isAtBottom: true, escapedFromLock: false },
  };
  const view = render(<Chat lock={lock} first={first} firstStatus="pending" next={next} />);
  Object.defineProperty(view.getByTestId("chat"), "clientHeight", { value: 600 });
  runFrame();
  act(() => void vi.advanceTimersByTime(1600));
  runFrame();
  actOnFirst(view.getByTestId("first"));
  scrollIntoView.mockClear();
  view.rerender(<Chat lock={lock} first={first} firstStatus="responded" next={next} />);
  runFrame();
  runFrame();
  const nextCard = view.getByTestId("next");
  const moved = scrollIntoView.mock.contexts.some((el) => nextCard.contains(el as Node));
  view.unmount();
  return moved;
}

describe("ApprovalCard handoff after an answer", () => {
  it("hands over after an option press", () => {
    expect(answerFirst((first) => fireEvent.click(within(first).getByText("React")))).toBe(true);
  });

  // Card keys skip a focused text box, so Enter from the Other choice (or Submit) sends it.
  it("hands over after an Other answer sent with Enter or with Submit", () => {
    const typeOther = (first: HTMLElement) => {
      const toggle = within(first).getByTestId("ask-user-question-custom-toggle");
      fireEvent.click(toggle);
      fireEvent.change(within(first).getByTestId("ask-user-question-custom-input"), {
        target: { value: "Svelte" },
      });
      return toggle;
    };
    const enter = (first: HTMLElement) => {
      const toggle = typeOther(first);
      toggle.focus();
      fireEvent.keyDown(toggle, { key: "Enter" });
    };
    const submit = (first: HTMLElement) => {
      typeOther(first);
      fireEvent.click(within(first).getByTestId("ask-user-question-submit"));
    };
    expect(answerFirst(enter)).toBe(true);
    expect(answerFirst(submit)).toBe(true);
  });

  it("does not hand over after a press that sends no answer", () => {
    const moved = answerFirst((first) => {
      fireEvent.click(within(first).getByTestId("ask-user-question-custom-toggle"));
      fireEvent.keyUp(within(first).getByTestId("ask-user-question-custom-input"), { key: "a" });
    });
    expect(moved).toBe(false);
  });
});
