// The card keys against the real cards (omnigent-ae, 2026-12-02): what a key does on each card,
// that a digit never approves a permission card, and where focus goes after an answer.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
import { summarizeApproval } from "@/lib/aeApprovalSummary";
import { aeAskCardOf, aeMasterCardOf } from "@/lib/aeMasterCard";
import { askSchema, cardSchema } from "@/lib/aeMasterCardFixture";
import { overlayIsOpen } from "@/lib/aeVoiceKeys";
import { AeApprovalSummary } from "./AeApprovalSummary";
import { AeAskCard, AeQuestionCard } from "./AeQuestionCard";
import { AeChoiceButtons } from "./AeChoiceButtons";
import { AskUserQuestionForm } from "./AskUserQuestionForm";
import { ExitPlanModeReview } from "./ExitPlanModeReview";

const client = new QueryClient();

function Keys({ children }: { children: ReactNode }) {
  useAeCardKeys();
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <div data-ae-main-chat="">{children}</div>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const main = (id: string, node: ReactNode) => <div data-ae-question={id}>{node}</div>;

function press(key: string, target: Element = document.body) {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(ev);
  });
  return ev;
}
const armUp = () => act(() => void vi.advanceTimersByTime(700));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // jsdom has no layout: every element counts as in view.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    top: 10,
    bottom: 50,
    left: 0,
    right: 100,
    width: 100,
    height: 40,
    x: 0,
    y: 10,
    toJSON: () => ({}),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const destructive = () =>
  summarizeApproval({
    phase: "tool_call",
    contentPreview: 'Bash({"command":"rm -rf build"})',
    message: "",
    policyName: "p",
    requestedSchema: {},
  })!;
const readOnly = () =>
  summarizeApproval({
    phase: "tool_call",
    contentPreview: 'Bash({"command":"ls"})',
    message: "",
    policyName: "p",
    requestedSchema: {},
  })!;
const write = () =>
  summarizeApproval({
    phase: "tool_call",
    contentPreview: 'Write({"file_path":"/tmp/a.txt","content":"x"})',
    message: "",
    policyName: "p",
    requestedSchema: {},
  })!;

function permission(
  summary = destructive(),
  approve = vi.fn(),
  reject = vi.fn(),
  oneAction = false,
) {
  return {
    approve,
    reject,
    node: (
      <AeApprovalSummary
        summary={summary}
        onApprove={approve}
        onReject={reject}
        actions={[
          { key: "a", label: "Approve once", description: "", componentId: "x", onClick: approve },
          ...(oneAction
            ? []
            : [
                {
                  key: "r",
                  label: "Not now",
                  description: "",
                  componentId: "y",
                  onClick: reject,
                },
              ]),
        ]}
      />
    ),
  };
}

const QUESTION = [
  {
    id: "fix",
    question: "Which fix?",
    header: "Fix",
    multiSelect: false,
    options: [
      { label: "Rename it", description: "Rename region to area." },
      { label: "Skip it", description: "Drop the sheet." },
    ],
  },
];
const DETAILED = [
  {
    ...QUESTION[0]!,
    options: [
      { label: "Rename it", description: "Rename region.\n\n- **a.py**: read `area`" },
      { label: "Skip it", description: "Drop the sheet." },
    ],
  },
];

describe("a digit never approves a permission card (real AeApprovalSummary)", () => {
  it("with focus inside the card, a digit does nothing: no focus move, no approval", () => {
    const p = permission();
    render(<Keys>{main("p", p.node)}</Keys>);
    const inside = screen.getByRole("button", { name: /Not now/ });
    inside.focus();
    for (const n of ["1", "2", "3", "4"]) press(n, inside);
    expect(document.activeElement).toBe(inside);
    expect(p.approve).not.toHaveBeenCalled();
  });
  it("focus on the details toggle of a destructive card: a digit moves nothing and a question card gets nothing", () => {
    const p = permission();
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main("p", p.node)}
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
      </Keys>,
    );
    armUp();
    const toggle = screen.getByTestId("ae-approval-details-toggle");
    toggle.focus();
    const ev = press("1", toggle);
    expect(document.activeElement).toBe(toggle);
    expect(p.approve).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
    press("Enter", toggle);
    expect(p.approve).not.toHaveBeenCalled();
  });
  it("from the page body no key reaches a permission card, Esc included", () => {
    const p = permission();
    render(<Keys>{main("p", p.node)}</Keys>);
    armUp();
    for (const k of ["1", "2", "Enter", "Escape"]) press(k);
    expect(p.approve).not.toHaveBeenCalled();
    expect(p.reject).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
  it("Esc with focus inside rejects", () => {
    const p = permission();
    render(<Keys>{main("p", p.node)}</Keys>);
    const inside = screen.getByRole("button", { name: /Approve once/ });
    inside.focus();
    press("Escape", inside);
    expect(p.reject).toHaveBeenCalledTimes(1);
  });
  it("Esc with focus inside a one-action (one row) card rejects", () => {
    const p = permission(destructive(), vi.fn(), vi.fn(), true);
    render(<Keys>{main("p", p.node)}</Keys>);
    expect(screen.getByTestId("approval-one-row")).toBeDefined();
    const inside = screen.getByRole("button", { name: /Approve once/ });
    inside.focus();
    press("Escape", inside);
    expect(p.reject).toHaveBeenCalledTimes(1);
    expect(p.approve).not.toHaveBeenCalled();
  });
  it("older question card plus newer permission card: a page digit never focuses a permission tile", () => {
    const p = permission();
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
        {main("p", p.node)}
      </Keys>,
    );
    armUp();
    press("2");
    expect(onSubmit).toHaveBeenCalledWith({ fix: "Skip it" });
    expect(p.approve).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Approve once/ })).not.toBe(document.activeElement);
  });
});

describe("the read-only permission card has its own keys", () => {
  it("with an older write card pending, focus inside the read card keys the read card", () => {
    const older = permission(write());
    const newer = permission(readOnly());
    render(
      <Keys>
        {main("w", older.node)}
        {main("r", newer.node)}
      </Keys>,
    );
    const readApprove = screen.getByRole("button", { name: /^Approve: / });
    readApprove.focus();
    press("Escape", readApprove);
    expect(newer.reject).toHaveBeenCalledTimes(1);
    expect(older.reject).not.toHaveBeenCalled();
    press("2", readApprove);
    expect(newer.approve).not.toHaveBeenCalled();
  });
});

describe("focus after an answer", () => {
  function Host({ onGone }: { onGone?: () => void }) {
    const [open, setOpen] = useState(true);
    if (!open) return null;
    return main(
      "q",
      <AskUserQuestionForm
        questions={QUESTION}
        onSubmit={() => {
          onGone?.();
          setOpen(false);
        }}
        onReject={vi.fn()}
      />,
    );
  }
  const composer = (
    <div data-composer-card>
      <textarea aria-label="composer" />
    </div>
  );

  it("never lands on a permission tile: the composer gets it, and a following Enter approves nothing", async () => {
    const p = permission();
    render(
      <Keys>
        <Host />
        {main("p", p.node)}
        {composer}
      </Keys>,
    );
    armUp();
    press("1");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("composer")));
    press("Enter", document.activeElement!);
    expect(p.approve).not.toHaveBeenCalled();
  });

  it("waits for a slow send: the card stays mounted past 150 ms, then focus goes to the composer", async () => {
    let finish: () => void = () => undefined;
    function Slow() {
      const [open, setOpen] = useState(true);
      finish = () => setOpen(false);
      return open
        ? main(
            "q",
            <AskUserQuestionForm
              questions={QUESTION}
              onSubmit={() => undefined}
              onReject={vi.fn()}
            />,
          )
        : null;
    }
    render(
      <Keys>
        <Slow />
        {composer}
      </Keys>,
    );
    armUp();
    press("1");
    await new Promise<void>((r) => {
      setTimeout(r, 250);
    });
    expect(document.activeElement).toBe(document.body);
    act(() => finish());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("composer")));
  });

  it("leaves focus where the person put it", async () => {
    render(
      <Keys>
        <Host onGone={() => screen.getByLabelText("other").focus()} />
        <textarea aria-label="other" />
        {composer}
      </Keys>,
    );
    armUp();
    press("1");
    await act(async () => {
      await new Promise<void>((r) => {
        setTimeout(r, 30);
      });
    });
    expect(document.activeElement).toBe(screen.getByLabelText("other"));
  });
});

describe("focus after an answer goes to the message box only", () => {
  const composer = (
    <div data-composer-card>
      <textarea aria-label="composer" />
    </div>
  );
  it("a second question card that scrolls into view gets no focus, and Enter answers nothing", async () => {
    const second = vi.fn();
    function Pair() {
      const [first, setFirst] = useState(true);
      return (
        <>
          {first &&
            main(
              "a",
              <AskUserQuestionForm
                questions={QUESTION}
                onSubmit={() => setFirst(false)}
                onReject={vi.fn()}
              />,
            )}
          {main(
            "b",
            <AskUserQuestionForm questions={QUESTION} onSubmit={second} onReject={vi.fn()} />,
          )}
        </>
      );
    }
    render(
      <Keys>
        <Pair />
        {composer}
      </Keys>,
    );
    armUp();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      top: 10,
      bottom: 50,
      left: 0,
      right: 100,
      width: 100,
      height: 40,
      x: 0,
      y: 10,
      toJSON: () => ({}),
    });
    // Two cards in view: a page digit does nothing; focus inside the first card answers it.
    const inside = screen.getAllByRole("button", { name: "Rename it" })[0]!;
    inside.focus();
    press("1", inside);
    await waitFor(() => expect(document.activeElement).toBe(document.body));
    press("Enter");
    expect(second).not.toHaveBeenCalled();
  });
  it("Enter that submits a multi-select answer sends focus to the main message box, not the side pane's", async () => {
    const MULTI = [{ ...QUESTION[0]!, multiSelect: true }];
    function Host() {
      const [open, setOpen] = useState(true);
      return open
        ? main(
            "q",
            <AskUserQuestionForm
              questions={MULTI}
              onSubmit={() => setOpen(false)}
              onReject={vi.fn()}
            />,
          )
        : null;
    }
    render(
      <Keys>
        <div data-ae-side-pane="">
          <div data-composer-card>
            <textarea aria-label="side composer" />
          </div>
        </div>
        <Host />
        {composer}
      </Keys>,
    );
    armUp();
    press("1");
    press("Enter");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("composer")));
  });
  it("a digit that only opens Details, then a mouse answer, moves no focus", async () => {
    function Host() {
      const [open, setOpen] = useState(true);
      return open
        ? main(
            "q",
            <AskUserQuestionForm
              questions={DETAILED}
              onSubmit={() => setOpen(false)}
              onReject={vi.fn()}
            />,
          )
        : null;
    }
    render(
      <Keys>
        <Host />
        {composer}
      </Keys>,
    );
    armUp();
    press("1");
    fireEvent.click(screen.getByTestId("ask-user-question-send"));
    await act(async () => {
      await new Promise<void>((r) => {
        setTimeout(r, 30);
      });
    });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("relay, ask and choice cards wait for the mis-tap guard", () => {
  const relay = () => {
    const onChoose = vi.fn();
    const card = aeMasterCardOf(cardSchema())!;
    return { onChoose, node: <AeQuestionCard card={card} onChoose={onChoose} /> };
  };
  const ask = () => {
    const onChoose = vi.fn();
    const card = aeAskCardOf(askSchema(undefined, { walk: true, session: true }))!;
    return { onChoose, node: <AeAskCard card={card} onChoose={onChoose} /> };
  };
  const choice = () => {
    const onChoose = vi.fn();
    return {
      onChoose,
      node: (
        <AeChoiceButtons
          field={{
            name: "q",
            title: "Which?",
            description: "",
            needsReject: true,
            choices: [
              { value: "a", label: "Alpha", fullLabel: "Alpha" },
              { value: "b", label: "Beta", fullLabel: "Beta" },
            ],
          }}
          onChoose={onChoose}
          onReject={vi.fn()}
        />
      ),
    };
  };
  it.each([
    ["AeQuestionCard", relay],
    ["AeAskCard", ask],
    ["AeChoiceButtons", choice],
  ])("%s: a digit at mount sends nothing, one after the window sends once", (_n, make) => {
    const c = make();
    render(<Keys>{main("c", c.node)}</Keys>);
    press("1");
    expect(c.onChoose).not.toHaveBeenCalled();
    armUp();
    press("1");
    press("1");
    expect(c.onChoose).toHaveBeenCalledTimes(1);
  });
  it("two question cards in view: a page-level digit does nothing", () => {
    const a = choice();
    const b = choice();
    render(
      <Keys>
        {main("a", a.node)}
        {main("b", b.node)}
      </Keys>,
    );
    armUp();
    press("1");
    expect(a.onChoose).not.toHaveBeenCalled();
    expect(b.onChoose).not.toHaveBeenCalled();
    const inside = screen.getAllByRole("button", { name: "Alpha" })[0]!;
    inside.focus();
    press("2", inside);
    expect(a.onChoose).toHaveBeenCalledWith({ q: "b" });
  });
  it("the ask card shows a hidden number chip, and the choice buttons announce the key without one", () => {
    const a = ask();
    const c = choice();
    render(
      <Keys>
        {main("a", a.node)}
        {main("c", c.node)}
      </Keys>,
    );
    const chips = document.querySelectorAll("kbd[aria-hidden='true']");
    expect(chips.length).toBe(2);
    expect(document.querySelector("[data-ae-question='c'] kbd")).toBeNull();
    expect(screen.getByRole("button", { name: "Alpha" }).getAttribute("aria-keyshortcuts")).toBe(
      "1",
    );
  });
});

describe("AskUserQuestionForm keys", () => {
  it("details mode: a digit picks without opening details, Esc closes opened details first", () => {
    const onSubmit = vi.fn();
    const onReject = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Keys>
          {main(
            "q",
            <AskUserQuestionForm questions={DETAILED} onSubmit={onSubmit} onReject={onReject} />,
          )}
        </Keys>
      </QueryClientProvider>,
    );
    armUp();
    press("1");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId("ask-user-question-send")).toBeDefined();
    expect(screen.queryByTestId("ask-user-question-option-details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Details for/ }));
    expect(screen.queryByTestId("ask-user-question-option-details")).not.toBeNull();
    press("Escape");
    expect(onReject).not.toHaveBeenCalled();
    press("Escape");
    expect(onReject).toHaveBeenCalledTimes(1);
  });
  it("details mode: Enter after a pick sends the pick", () => {
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={DETAILED} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
      </Keys>,
    );
    armUp();
    press("1");
    press("Enter");
    press("Enter");
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ fix: "Rename it" });
  });
  it("one tap: a digit sends once; Enter alone does nothing", () => {
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
      </Keys>,
    );
    armUp();
    press("Enter");
    expect(onSubmit).not.toHaveBeenCalled();
    press("2");
    press("2");
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ fix: "Skip it" });
  });
  it("Other selected: the first Esc clears it and keeps the text, the second cancels", () => {
    const onReject = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={vi.fn()} onReject={onReject} />,
        )}
      </Keys>,
    );
    armUp();
    const text = screen.getByTestId("ask-user-question-custom-input") as HTMLTextAreaElement;
    fireEvent.change(text, { value: "mine", target: { value: "mine" } });
    const toggle = screen.getByTestId("ask-user-question-custom-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    toggle.focus();
    press("Escape", toggle);
    expect(toggle.checked).toBe(false);
    expect(text.value).toBe("mine");
    expect(onReject).not.toHaveBeenCalled();
    press("Escape", toggle);
    expect(onReject).toHaveBeenCalledTimes(1);
  });
  it("a digit typed inside the card's own text box reaches the box", () => {
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
      </Keys>,
    );
    armUp();
    const text = screen.getByTestId("ask-user-question-custom-input");
    text.focus();
    const ev = press("1", text);
    expect(ev.defaultPrevented).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("a real open dialog stops every key", () => {
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
        <div role="dialog" />
      </Keys>,
    );
    expect(overlayIsOpen()).toBe(true);
    armUp();
    press("1");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("ExitPlanModeReview keys", () => {
  it("takes no digit; Esc closes the feedback box", () => {
    const onAccept = vi.fn();
    const onAcceptAuto = vi.fn();
    render(
      <Keys>
        {main(
          "p",
          <ExitPlanModeReview
            plan="# Plan"
            onAccept={onAccept}
            onAcceptAuto={onAcceptAuto}
            onReject={vi.fn()}
          />,
        )}
      </Keys>,
    );
    const tile3 = screen.getByRole("button", { name: /Change the plan/ });
    const tile1 = screen.getByRole("button", { name: /Yes, auto mode/ });
    tile1.focus();
    press("3", tile1);
    expect(document.activeElement).toBe(tile1);
    expect(onAccept).not.toHaveBeenCalled();
    expect(onAcceptAuto).not.toHaveBeenCalled();
    fireEvent.click(tile3);
    expect(screen.getByTestId("exit-plan-mode-feedback")).toBeDefined();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    press("Escape", cancel);
    expect(screen.queryByTestId("exit-plan-mode-feedback")).toBeNull();
  });
});

describe("a link in the plan text", () => {
  it("with focus on it, a digit moves nothing and a question card gets nothing", () => {
    const onAcceptAuto = vi.fn();
    const onSubmit = vi.fn();
    render(
      <Keys>
        {main(
          "p",
          <ExitPlanModeReview
            plan="See [the notes](https://example.com/notes)."
            onAccept={vi.fn()}
            onAcceptAuto={onAcceptAuto}
            onReject={vi.fn()}
          />,
        )}
        {main(
          "q",
          <AskUserQuestionForm questions={QUESTION} onSubmit={onSubmit} onReject={vi.fn()} />,
        )}
      </Keys>,
    );
    armUp();
    const link = screen.getByRole("link", { name: "the notes" });
    link.focus();
    press("1", link);
    expect(document.activeElement).toBe(link);
    expect(onAcceptAuto).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
