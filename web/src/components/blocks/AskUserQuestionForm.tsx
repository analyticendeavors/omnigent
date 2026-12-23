// Interactive form for Claude Code's built-in ``AskUserQuestion``
// tool. Rendered inside the existing ``ApprovalCard`` when the
// PermissionRequest carries a structured ``ask_user_question``
// payload — see :file:`@/lib/askUserQuestion`.
//
// **Carousel** layout: only one question is visible at a time with
// Prev / Next / Submit navigation. ``Question N of M`` indicator
// keeps progress legible without stacking N fieldsets vertically.
//
// Each question section renders:
//   - the question text in primary foreground color + an optional
//     ``header`` badge in muted text
//   - radio inputs (single-select) or checkboxes (multi-select)
//     for the predefined options, each a tile with the option's
//     description under the label in muted text
//   - above all of it, the text the question string asks to be
//     read first, when it carries any (``aeSplitReading``)
//   - a "Type something" custom-input row at the bottom of the
//     option list — same radio/checkbox prefix as the real
//     options, so visually it's "one more option" whose value the
//     user types. The radio/checkbox is part of the same group
//     as the predefined options (single-select mutex; multi-select
//     independent toggle).
//   - a folded "Show preview" toggle once a picked option has a
//     ``preview``; it opens <pre> blocks for every picked option that
//     has one (single-select: 0 or 1; multi-select: one per picked
//     option) and folds again when the question or the pick changes.
//
// Submit is gated on EVERY question having an answer (a predefined
// option selected, or the custom row selected with non-empty text).
// Selections are gathered into a flat ``{[question id or text]:
// answer}`` map matching MCP's ``ElicitResult.content`` shape and
// passed to ``onSubmit``.

import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ClaudeQuestion } from "@/lib/askUserQuestion";
import { aeSplitDescription, aeSplitReading } from "@/lib/aeReadFirst";
import { useAeArmed } from "@/hooks/useAeArmed";
import { useAeStepIntoView } from "@/hooks/useAeStepIntoView";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { clickAeTile } from "@/lib/aeCardKeys";
import { AeActionTile } from "./AeActionTile";
import { AeOptionTile, aeTileGridClass } from "./AeOptionTile";
import { AeReadFirst } from "./AeReadFirst";

/**
 * Map from question id/text → either a single selected label
 * (single-select) or a list of labels (multi-select).
 */
export type AskUserQuestionAnswers = Record<string, string | string[]>;

interface AskUserQuestionFormProps {
  questions: ClaudeQuestion[];
  onSubmit: (answers: AskUserQuestionAnswers) => void;
  onReject: () => void;
  /** Draws "Explain more" beside Cancel; only a prompt that can carry feedback passes it. */
  onExplainMore?: () => void;
  /**
   * A host that keeps this form mounted after a failed send changes this number: the sent guard
   * clears, so the tiles and Cancel answer again. A remount (a `key`) would wipe typed text.
   */
  resetSignal?: number;
}

/**
 * Derive the final answer for a question given the current state.
 * Returns ``null`` when the question is unanswered.
 *
 * Single-select: when the custom row is selected, the custom text
 * is the answer (and must be non-empty). Otherwise the selected
 * option label is the answer.
 *
 * Multi-select: the answer is the union of selected option labels
 * and (the custom text, when the custom row is selected and the
 * text is non-empty). Deduped so a typed value matching an already-
 * checked option doesn't appear twice.
 */
function answerForQuestion(
  question: ClaudeQuestion,
  selection: string | string[],
  customSelected: boolean,
  customText: string,
): string | string[] | null {
  const customValue = customText.trim();
  if (question.multiSelect) {
    const selected = Array.isArray(selection) ? selection : [];
    const all =
      customSelected && customValue ? Array.from(new Set([...selected, customValue])) : selected;
    return all.length > 0 ? all : null;
  }
  if (customSelected) {
    return customValue || null;
  }
  return typeof selection === "string" && selection ? selection : null;
}

function questionKey(question: ClaudeQuestion): string {
  return question.id && question.id.length > 0 ? question.id : question.question;
}

export function AskUserQuestionForm({
  questions,
  onSubmit,
  onReject,
  onExplainMore,
  resetSignal,
}: AskUserQuestionFormProps) {
  // Currently-visible question (carousel index).
  const [currentIndex, setCurrentIndex] = useState(0);
  // The preview fold opens for one question and pick only: any pick or question change folds it.
  const [previewOpenFor, setPreviewOpenFor] = useState<string | null>(null);
  useEffect(() => setPreviewOpenFor(null), [currentIndex]);
  // One tap (2026-12-02): the form root, the mis-tap guard and the label already sent. The guard
  // resets when the form remounts (ApprovalCard: a failed send puts the card back to pending) or
  // when the host that keeps the form mounted (the Codex card) changes `resetSignal`.
  const rootRef = useRef<HTMLDivElement>(null);
  // The paused band draws a second copy of this form while the chat's own is mounted: without a
  // scope per copy, a label here would tick the other copy's input.
  const fieldScope = useId();
  const isArmed = useAeArmed(rootRef);
  useAeStepIntoView(rootRef, currentIndex);
  const sentRef = useRef(false);
  // True once the latest key action ran `onSubmit` (a pick sets `sentRef`; a multi-select, several-question or Other answer does not).
  const submittedRef = useRef(false);
  const [sentLabel, setSentLabel] = useState<string | null>(null);
  useEffect(() => {
    sentRef.current = false;
    setSentLabel(null);
  }, [resetSignal]);

  // Per-question option selection. Single-select stores a string;
  // multi-select stores a deduped array.
  const [selections, setSelections] = useState<Record<string, string | string[]>>(() => {
    const initial: Record<string, string | string[]> = {};
    for (const q of questions) {
      initial[questionKey(q)] = q.multiSelect ? [] : "";
    }
    return initial;
  });

  // Per-question custom-input state. ``text`` is what the user
  // typed; ``selected`` is whether the custom row's radio/checkbox
  // is checked (which determines whether the typed text is part of
  // the answer).
  const [customSelected, setCustomSelected] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const q of questions) initial[questionKey(q)] = false;
    return initial;
  });
  const [customInputs, setCustomInputs] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const q of questions) initial[questionKey(q)] = "";
    return initial;
  });

  const handleSingleSelect = (key: string, label: string) => {
    // Single-select mutex: clicking a real option clears the
    // custom row selection so the radio group exposes exactly one
    // chosen value.
    setSelections((prev) => ({ ...prev, [key]: label }));
    setCustomSelected((prev) => ({ ...prev, [key]: false }));
    setPreviewOpenFor(null);
  };

  const handleCustomToggleSingle = (key: string) => {
    // Selecting the custom row clears the real-option selection
    // for the same single-select mutex reason.
    setCustomSelected((prev) => ({ ...prev, [key]: true }));
    setSelections((prev) => ({ ...prev, [key]: "" }));
    setPreviewOpenFor(null);
  };

  const handleMultiToggle = (key: string, label: string) => {
    setSelections((prev) => {
      const current = prev[key];
      const set = new Set(Array.isArray(current) ? current : []);
      if (set.has(label)) {
        set.delete(label);
      } else {
        set.add(label);
      }
      return { ...prev, [key]: Array.from(set) };
    });
    setPreviewOpenFor(null);
  };

  const handleCustomToggleMulti = (key: string) => {
    setCustomSelected((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCustomInput = (key: string, e: ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    setCustomInputs((prev) => ({ ...prev, [key]: text }));
    // Typing implies intent to use the custom answer — auto-check
    // the custom radio/checkbox so the user doesn't have to click
    // twice. Clearing the text doesn't auto-uncheck (the user may
    // want to retype).
    if (text && !customSelected[key]) {
      const question = questions.find((q) => questionKey(q) === key);
      if (question && !question.multiSelect) {
        handleCustomToggleSingle(key);
      } else {
        setCustomSelected((prev) => ({ ...prev, [key]: true }));
      }
    }
  };

  // Every question needs at least one answer. Without this guard
  // the form submits half-filled answers and the LLM sees ``null``
  // for the missing slots.
  const allAnswered = questions.every((q) => {
    const key = questionKey(q);
    return (
      answerForQuestion(
        q,
        selections[key] ?? "",
        customSelected[key] ?? false,
        customInputs[key] ?? "",
      ) !== null
    );
  });

  // ``pick`` is a one-tap choice label: it stands in for the selection state, which a state
  // update may not have committed yet, and the answer is then sent once.
  const handleSubmit = (pick?: string) => {
    if (sentRef.current) return;
    const finalAnswers: AskUserQuestionAnswers = {};
    for (const q of questions) {
      const key = questionKey(q);
      const answer =
        pick === undefined
          ? answerForQuestion(
              q,
              selections[key] ?? "",
              customSelected[key] ?? false,
              customInputs[key] ?? "",
            )
          : answerForQuestion(q, pick, false, "");
      if (answer === null) return; // unreachable while ``allAnswered`` gates the button
      finalAnswers[key] = answer;
    }
    if (pick !== undefined) {
      sentRef.current = true;
      setSentLabel(pick);
    }
    submittedRef.current = true;
    onSubmit(finalAnswers);
  };

  // A single-select, single-question tap or Send, once the mis-tap guard is open.
  const sendOne = (label: string) => {
    if (!isArmed()) return;
    handleSubmit(label);
  };

  // Number keys, Enter and Esc (desktop). Each does what the tap or button it stands for does.
  const keyState = questions[currentIndex];
  useAeCardKeyRegistration({
    kind: "question",
    root: () => rootRef.current,
    armed: isArmed,
    sent: () => sentRef.current || submittedRef.current,
    pick: (n) => {
      submittedRef.current = false;
      return !sentRef.current && clickAeTile(rootRef.current, n);
    },
    enter: () => {
      submittedRef.current = false;
      if (!keyState || sentRef.current) return false;
      const key = questionKey(keyState);
      const picked = selections[key];
      const isOne = questions.length === 1 && !keyState.multiSelect;
      if (isOne && !customSelected[key] && typeof picked === "string" && picked) {
        const detailed = keyState.options.some(
          (opt) => aeSplitDescription(opt.description ?? "").details || opt.preview,
        );
        if (!detailed) return false;
        sendOne(picked);
        return true;
      }
      const answered =
        answerForQuestion(
          keyState,
          picked ?? "",
          customSelected[key] ?? false,
          customInputs[key] ?? "",
        ) !== null;
      if (currentIndex < questions.length - 1) {
        if (!answered) return false;
        setCurrentIndex((i) => i + 1);
        return true;
      }
      if ((!isOne || customSelected[key]) && allAnswered) {
        handleSubmit();
        return true;
      }
      return false;
    },
    escape: () => {
      const open = rootRef.current?.querySelector<HTMLElement>(
        '[data-testid="ask-user-question-option-details-toggle"][aria-expanded="true"]',
      );
      if (open) {
        open.click();
        return true;
      }
      if (sentRef.current) return false;
      // Other selected: the first Esc clears that choice (the typed text stays), the next cancels.
      const k = keyState ? questionKey(keyState) : "";
      if (k && customSelected[k]) {
        setCustomSelected((prev) => ({ ...prev, [k]: false }));
        return true;
      }
      sentRef.current = true;
      onReject();
      return true;
    },
  });

  const current = questions[currentIndex];
  if (!current) return null;
  const currentKey = questionKey(current);
  const shown = aeSplitReading(current.question);
  // A later question with nothing of its own to read keeps the first question's reading.
  const reading = shown.reading || aeSplitReading(questions[0]!.question).reading;
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === questions.length - 1;

  // Selected labels drive the preview render. Only PREDEFINED
  // options contribute previews — the custom row has no preview
  // to show. Single-select: 0 or 1 selected option (custom doesn't
  // contribute). Multi-select: 0 to N selected options.
  const selectedLabels: string[] = current.multiSelect
    ? Array.isArray(selections[currentKey])
      ? (selections[currentKey] as string[])
      : []
    : !customSelected[currentKey] &&
        typeof selections[currentKey] === "string" &&
        selections[currentKey]
      ? [selections[currentKey] as string]
      : [];
  const previewsToShow = current.options.filter(
    (opt) => selectedLabels.includes(opt.label) && opt.preview,
  );
  const previewFor = `${currentKey}\u0000${selectedLabels.join("\u0000")}`;
  const previewOpen = previewOpenFor === previewFor;
  const previewPanelId = `${fieldScope}${currentKey}__preview`;

  const split = current.options.map((opt) => aeSplitDescription(opt.description ?? ""));
  const hasDetails = split.some((part) => part.details);
  const oneQuestion = questions.length === 1 && !current.multiSelect;
  // Mode A: no choice has details, so a tap sends. Mode B: a picked tile carries a Send button.
  // A choice with a preview needs a pick too: its folded preview shows under the tiles once picked.
  const tapSends = oneQuestion && !hasDetails && !current.options.some((opt) => opt.preview);
  const sent = sentLabel !== null;

  const customRowId = `${fieldScope}${currentKey}__custom`;
  const customRowChecked = customSelected[currentKey] ?? false;
  const customRowValue = customInputs[currentKey] ?? "";

  const cancelButton = (
    <Button
      size="sm"
      variant="outline"
      onClick={onReject}
      disabled={sent}
      className={onExplainMore ? undefined : "ml-auto"}
      componentId="question.cancel"
    >
      <XIcon className="mr-1 size-3.5" />
      Cancel
    </Button>
  );

  return (
    <div
      ref={rootRef}
      className="@container/askq flex min-w-0 flex-col gap-2 text-foreground"
      data-testid="ask-user-question-form"
    >
      {reading && <AeReadFirst key={`reading:${reading}`} reading={reading} question fold />}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span data-testid="ask-user-question-progress">
          Question {currentIndex + 1} of {questions.length}:
        </span>
        {current.header && (
          <span className="text-muted-foreground text-sm rounded bg-muted px-1.5 py-0.5">
            {current.header}
          </span>
        )}
      </div>

      <fieldset className="flex flex-col gap-2 min-w-0" data-testid="ask-user-question-section">
        <legend
          key={`${currentKey}:legend`}
          className="text-foreground text-ui font-medium flex items-center gap-2 mb-2 min-w-0 max-w-full [overflow-wrap:anywhere]"
        >
          {shown.question}
        </legend>
        <div className="flex flex-col gap-2">
          <div key={`${currentKey}:grid`} className={aeTileGridClass(current.options.length)}>
            {current.options.map((opt, at) => {
              const { summary, details } = split[at]!;
              const inputId = `${fieldScope}${currentKey}-${opt.label}`;
              if (current.multiSelect) {
                const sel = selections[currentKey];
                return (
                  <AeOptionTile
                    key={opt.label}
                    type="checkbox"
                    id={inputId}
                    data-ae-choice-index={at + 1}
                    keyHint={at < 4 ? at + 1 : undefined}
                    checked={Array.isArray(sel) && sel.includes(opt.label)}
                    onChange={() => handleMultiToggle(currentKey, opt.label)}
                    label={opt.label}
                    description={summary}
                    details={details}
                  />
                );
              }
              if (tapSends) {
                return (
                  <AeActionTile
                    key={opt.label}
                    label={opt.label}
                    description={summary}
                    index={at + 1}
                    keyHint={at < 4 ? at + 1 : undefined}
                    ariaLabel={opt.label}
                    pressed={sentLabel === opt.label}
                    disabled={sent && sentLabel !== opt.label}
                    onClick={() => sendOne(opt.label)}
                    componentId="question.choice"
                  />
                );
              }
              return (
                <AeOptionTile
                  key={opt.label}
                  type="radio"
                  id={inputId}
                  data-ae-choice-index={at + 1}
                  keyHint={at < 4 ? at + 1 : undefined}
                  name={`${fieldScope}${currentKey}`}
                  checked={selections[currentKey] === opt.label && !customSelected[currentKey]}
                  onChange={() => handleSingleSelect(currentKey, opt.label)}
                  label={opt.label}
                  description={summary}
                  details={details}
                  disabled={sent}
                  onSend={oneQuestion ? () => sendOne(opt.label) : undefined}
                  sendDisabled={sent}
                />
              );
            })}
          </div>
          {previewsToShow.length > 0 && (
            <div
              key={`${currentKey}:previews`}
              className="flex flex-col items-start gap-1"
              data-testid="ask-user-question-previews"
            >
              <button
                type="button"
                onClick={() => setPreviewOpenFor(previewOpen ? null : previewFor)}
                aria-expanded={previewOpen}
                aria-controls={previewPanelId}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-sm text-muted-foreground hover:text-foreground"
                data-testid="ask-user-question-preview-toggle"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3.5 shrink-0 transition-transform",
                    previewOpen && "rotate-90",
                  )}
                />
                {previewOpen ? "Hide preview" : "Show preview"}
              </button>
              <div id={previewPanelId} hidden={!previewOpen} className="flex w-full flex-col gap-1">
                {previewOpen &&
                  previewsToShow.map((opt) => (
                    <pre
                      key={opt.label}
                      className="overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-sm whitespace-pre-wrap"
                    >
                      {opt.preview}
                    </pre>
                  ))}
              </div>
            </div>
          )}
          {/* Custom-input row — visually "one more option" with a
              matching radio/checkbox prefix, so the user picks
              between predefined options and free-form input the
              same way. */}
          <div
            data-testid="ask-user-question-input-row"
            className="flex flex-col gap-2 @2xl/askq:flex-row @2xl/askq:items-center"
          >
            <label
              key={`${currentKey}:input`}
              htmlFor={customRowId}
              className="flex min-h-11 min-w-0 @2xl/askq:flex-1 cursor-pointer items-start gap-2 rounded-lg border border-dashed px-3 py-2.5 text-ui text-foreground has-checked:border-solid has-checked:border-primary"
            >
              <input
                type={current.multiSelect ? "checkbox" : "radio"}
                id={customRowId}
                name={current.multiSelect ? undefined : `${fieldScope}${currentKey}`}
                checked={customRowChecked}
                onChange={() =>
                  current.multiSelect
                    ? handleCustomToggleMulti(currentKey)
                    : handleCustomToggleSingle(currentKey)
                }
                className="mt-1"
                data-testid="ask-user-question-custom-toggle"
              />
              {/* ``field-sizing-content`` (Tailwind v4 / CSS) auto-grows
                  the textarea to fit its content, so typing past the
                  first line wraps and expands downward instead of
                  scrolling within a fixed single row. */}
              <textarea
                rows={1}
                placeholder="Type something"
                value={customRowValue}
                onChange={(e) => handleCustomInput(currentKey, e)}
                data-testid="ask-user-question-custom-input"
                className="field-sizing-content flex-1 resize-none bg-transparent text-ui placeholder:text-muted-foreground focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2 @2xl/askq:shrink-0">
              {!oneQuestion && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCurrentIndex((i) => i - 1)}
                  disabled={isFirst}
                  data-testid="ask-user-question-prev"
                  componentId="question.prev"
                >
                  <ChevronLeftIcon className="mr-1 size-3.5" />
                  Prev
                </Button>
              )}
              {!isLast && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCurrentIndex((i) => i + 1)}
                  data-testid="ask-user-question-next"
                  className="grow @md/askq:grow-0"
                  componentId="question.next"
                >
                  Next
                  <ChevronRightIcon className="ml-1 size-3.5" />
                </Button>
              )}
              {isLast && (!oneQuestion || customRowChecked) && (
                <Button
                  size="sm"
                  onClick={() => handleSubmit()}
                  disabled={!allAnswered}
                  data-testid="ask-user-question-submit"
                  className="grow @md/askq:grow-0"
                  componentId="question.submit"
                >
                  <CheckIcon className="mr-1 size-3.5" />
                  Submit
                </Button>
              )}
              {onExplainMore ? (
                // One group, so a narrow card wraps both buttons together and keeps them right.
                <div className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={onExplainMore}
                    disabled={sent}
                    data-testid="ask-user-question-explain-more"
                    componentId="question.explain_more"
                  >
                    Explain more
                  </Button>
                  {cancelButton}
                </div>
              ) : (
                cancelButton
              )}
            </div>
          </div>
        </div>
      </fieldset>

      {sent && (
        <p role="status" aria-live="polite" className="sr-only">
          Answer sent: {sentLabel}
        </p>
      )}
    </div>
  );
}
