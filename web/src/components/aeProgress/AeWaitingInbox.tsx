// Everything waiting on the user, as one list of mini cards (omnigent-ae, 2026-12-10). The same
// card draws in the tray's Your move box for every chat: a kind tag, the time, x to clear it with
// a reason, the question in full, the buttons that fit its kind (Open page and Paste vote line on
// a vote, Show and Copy prompt and Paste results on a desktop run, every choice on a decision,
// Done on a task) and Jump.
// Every line the chat must read is queued in the chat (`aeDeliver`); the server hears of it only
// when the line sends, so a line deleted from the queue leaves the row answerable.

import { AE_KIND_TONE, AE_KIND_TONE_AMBER } from "@/lib/aeWaitingKindTone";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { showToast } from "@/components/ui/toast";
import { aeClock } from "@/lib/aeProgress";
import { aeActionInFlight, useAeActionsInFlight } from "@/lib/aeQueuedActions";
import { AE_READING_ANSWER } from "@/lib/aeReadingAnswer";
import {
  AE_DISMISS_REASONS,
  AE_UNDO_MS,
  type AeDismissReason,
  aeCanClear,
  aeClearedText,
  aeOrdinal,
  aeQueuedClear,
  aeQueuedPosition,
  aeStripFormatChars,
} from "@/lib/aeWaitingActions";
import {
  type AeWaitingItem,
  aeIsStepId,
  aeWaitingIsCard,
  aeWaitingKindLabel,
  useAeWaitingShown,
} from "@/lib/aeWaitingCards";
import {
  type AeInboxGroup,
  aeAnswerItem,
  aeChatSummary,
  aeClearItem,
  aeConflictItemFor,
  aeExplainItem,
  aeInboxGroups,
  aeInboxTitle,
} from "@/lib/aeWaitingInbox";
import { copyText } from "@/lib/clipboard";
import { Link, useNavigate } from "@/lib/routing";
import { AeLinkedText } from "@/components/aeProgress/AeLinkedText";
import { useAeOpenPage } from "@/components/aeProgress/useAeOpenPage";
import { useAeRabbitPress } from "@/components/AeRabbitCard";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";
import { aeRecommendedIndex } from "@/lib/aeChoiceLook";
import {
  AE_BADGE_ON_FILL,
  AE_BTN,
  AE_CONFLICT_TEXT,
  AE_BTN_MAIN,
  AE_BTN_OTHER,
  AE_EXPLAIN,
  AE_EXPLAIN_Q,
} from "@/lib/aeButtonLook";
import { aeOpenAccessCard } from "@/lib/aeAccessRequest";
import { aeOpenSecretCard } from "@/lib/aeSecretRequest";
import { AeFixConflicts } from "@/components/aeProgress/AeFixConflicts";
import { AeStoppedRow } from "@/components/aeProgress/AeStoppedRow";
import { AeMergeForMe } from "@/components/aeProgress/AeMergeForMe";
import { AE_MERGE_FOR_ME_WORDS, aeMergePr } from "@/lib/aeMergeForMe";

const AMBER = "text-amber-700 dark:text-[#e8a23a]";
const SMALL_BTN =
  "max-md:min-h-11 inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[7px] border border-border bg-foreground/5 px-[9px] py-px text-[12.5px] font-semibold text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const QUIET_BTN =
  "bg-transparent font-medium text-muted-foreground dark:bg-transparent dark:text-[#c9ccd4]";
// A phone gives Jump a 44 px square to tap, the words centred in it.
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";
// A mini card's buttons (2A): the main action filled, the rest outlined; 44 px tall on a phone.
const MAIN_BTN = cn(AE_BTN, AE_BTN_MAIN);
const OTHER_BTN = cn(AE_BTN, AE_BTN_OTHER);

export function AeKindTag({ kind, className }: { kind: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-[4px] border px-[5px] text-[10px] leading-[15px] font-bold tracking-[0.06em]",
        AE_KIND_TONE[kind] ?? AE_KIND_TONE_AMBER,
        className,
      )}
      data-testid="ae-kind-tag"
    >
      {aeWaitingKindLabel(kind)}
    </span>
  );
}

export type Box = "vote" | "results" | null;

/** The buttons a row's kind takes, before its x and Jump: the main action filled, the rest outlined. */
/** The chat whose pane draws the inbox. */
const HereChat = createContext<string | null>(null);

function KindButtons({
  item,
  promptOpen,
  nowMs,
  onAnswer,
  onBox,
  onPrompt,
}: {
  item: AeWaitingItem;
  promptOpen: boolean;
  nowMs: number;
  onAnswer: (text: string) => void;
  onBox: (box: Box) => void;
  onPrompt: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const openPage = useAeOpenPage();
  // The chat whose pane draws the list: a row of its own needs no Open chat.
  const here = useContext(HereChat);
  const isStep = aeIsStepId(item.id);
  if (item.kind === "merge") return null;
  if (item.kind === "prompt" || item.kind === "stuck" || item.kind === "start") {
    return <PromptActions item={item} here={here} />;
  }
  if (item.kind === "secret" || item.kind === "access")
    return <SecretActions item={item} here={here} />;
  if (item.kind === "rabbit") return <RabbitActions item={item} here={here} />;
  if (item.kind === "conflict") {
    return (
      <span className="contents">
        {item.can_fix && item.session_id && item.url && (
          <AeFixConflicts
            sessionId={item.session_id}
            prUrl={item.url}
            sentAt={item.fix_sent_at}
            fixing={Boolean(item.fixing)}
            sentTo={item.fix_sent_to}
            sentToTitle={item.fix_sent_to_title}
            nowMs={nowMs}
          />
        )}
        {item.session_id && item.session_id !== here && (
          <button
            type="button"
            className={OTHER_BTN}
            onClick={() => navigate(`/c/${encodeURIComponent(item.session_id!)}`)}
            data-testid="ae-row-open-chat"
          >
            Open chat ›
          </button>
        )}
      </span>
    );
  }
  if (item.kind === "vote") {
    const page = item.page && item.session_id;
    return (
      <span className="contents">
        {page && (
          <button
            type="button"
            className={MAIN_BTN}
            onClick={() => openPage(item.session_id!, item.page!)}
            data-testid="ae-row-open-page"
          >
            Open page
          </button>
        )}
        <button
          type="button"
          className={page ? OTHER_BTN : MAIN_BTN}
          onClick={() => onBox("vote")}
          data-testid="ae-row-paste-vote"
        >
          Paste vote line
        </button>
      </span>
    );
  }
  if (item.kind === "run") {
    const prompt = item.more?.trim();
    return (
      <span className="contents">
        {prompt && (
          <>
            <AeCopyPrompt
              prompt={prompt}
              className={MAIN_BTN}
              onCopy={() => onPrompt(true)}
              testId="ae-row-copy-prompt"
            />
            <button
              type="button"
              className={OTHER_BTN}
              aria-expanded={promptOpen}
              onClick={() => onPrompt(!promptOpen)}
              data-testid="ae-row-show-prompt"
            >
              {promptOpen ? "Hide prompt" : "Show prompt"}
            </button>
          </>
        )}
        <button
          type="button"
          className={prompt ? OTHER_BTN : MAIN_BTN}
          onClick={() => onBox("results")}
          data-testid="ae-row-paste-results"
        >
          Paste results
        </button>
      </span>
    );
  }
  if (isStep) {
    return (
      <span className="contents">
        <button
          type="button"
          className={MAIN_BTN}
          onClick={() => onAnswer("Done")}
          data-testid="ae-row-done"
        >
          Done
        </button>
        <button
          type="button"
          className={OTHER_BTN}
          onClick={() => onBox("results")}
          data-testid="ae-row-paste-results"
        >
          Paste results
        </button>
      </span>
    );
  }
  // A card that takes several answers opens in full: its row cannot tick.
  if (item.kind === "look" || item.choices.length === 0 || item.multi_select === true) {
    if (item.kind === "task" && item.choices.length === 0) {
      return (
        <button
          type="button"
          className={MAIN_BTN}
          onClick={() => onAnswer("Done")}
          data-testid="ae-row-done"
        >
          Done
        </button>
      );
    }
    return (
      <button
        type="button"
        className={MAIN_BTN}
        onClick={() => navigate(item.url)}
        data-testid="ae-row-open"
      >
        {item.kind === "look" ? "Open" : "Answer"}
      </button>
    );
  }
  // Every choice, as on the chat's own card; only the asker's recommended one is filled.
  const recommended = aeRecommendedIndex(item, item.choices);
  return (
    <>
      {item.choices.map((choice, index) => (
        <button
          // oxlint-disable-next-line no-array-index-key -- the card's own order, never reordered
          key={index}
          type="button"
          className={index === recommended ? MAIN_BTN : OTHER_BTN}
          title={item.choice_details?.[index] || undefined}
          onClick={() => onAnswer(choice)}
          data-testid="ae-row-choice"
          data-recommended={index === recommended ? "" : undefined}
        >
          {choice}
          {index === recommended && <span className={AE_BADGE_ON_FILL}>Recommended</span>}
        </button>
      ))}
    </>
  );
}

/** The paste box under a row or a card: a vote line, or a desktop run's results. */
export function AePasteBox({
  box,
  busy,
  onSend,
  onClose,
}: {
  box: Exclude<Box, null>;
  busy: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const vote = box === "vote";
  return (
    <div className="grid basis-full gap-1.5 pt-1" data-testid="ae-row-box">
      <textarea
        ref={ref}
        value={text}
        rows={vote ? 2 : 4}
        aria-label={vote ? "Vote line" : "Results"}
        placeholder={vote ? "Paste the line the vote page copied…" : "Paste the results…"}
        className="w-full resize-y rounded-lg border border-input bg-black/[0.04] px-2.5 py-1.5 font-mono text-[12.5px] leading-snug text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-[#6b6f7a] dark:bg-black/[0.22]"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      />
      <div className="flex items-center justify-end gap-1.5">
        {vote ? (
          <button type="button" className={cn(SMALL_BTN, QUIET_BTN)} onClick={onClose}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className={cn(SMALL_BTN, QUIET_BTN)}
            disabled={busy}
            onClick={() => onSend("Done")}
            data-testid="ae-row-nothing"
          >
            Done, nothing to paste
          </button>
        )}
        <button
          type="button"
          className={cn(SMALL_BTN, AE_BTN_MAIN)}
          disabled={busy || !text.trim()}
          onClick={() => onSend(text.trim())}
          data-testid="ae-row-send"
        >
          {vote ? "Send vote" : "Send results"}
        </button>
      </div>
    </div>
  );
}

/** The x's reason chips: picking one is the confirm. */
function ReasonChips({
  item,
  onPick,
  onKeep,
}: {
  item: AeWaitingItem;
  onPick: (reason: AeDismissReason) => void;
  onKeep: () => void;
}) {
  const labelId = useId();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex basis-full flex-wrap items-center gap-1.5 rounded-lg bg-black/[0.05] px-[9px] py-1 text-[13px] dark:bg-black/[0.18]"
      data-testid="ae-row-reasons"
      onKeyDown={(event) => {
        if (event.key === "Escape") onKeep();
      }}
    >
      <span id={labelId} className="min-w-[8rem] flex-1 text-foreground/80">
        Why clear it?<span className="sr-only"> {item.text}</span>
      </span>
      {AE_DISMISS_REASONS.map(({ reason, label }, index) => (
        <button
          key={reason}
          ref={index === 0 ? first : undefined}
          type="button"
          className="cursor-pointer rounded-full border border-border px-2.5 py-px max-md:min-h-11 text-[12.5px] whitespace-nowrap text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none dark:border-[#6b6f7a]"
          onClick={() => onPick(reason)}
          data-testid="ae-row-reason"
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className={cn(SMALL_BTN, QUIET_BTN)}
        onClick={onKeep}
        data-testid="ae-row-keep"
      >
        Keep
      </button>
    </div>
  );
}

/**
 * A desktop run's prompt, read-only and in full, cleaned of invisible format characters: Copy
 * prompt copies exactly these words, so nothing reaches the desktop that was not on screen.
 */
export function AePromptBlock({ prompt, testId }: { prompt: string; testId: string }) {
  return (
    <pre
      aria-label="Desktop prompt"
      className="max-h-48 basis-full overflow-auto rounded-lg border border-border bg-black/[0.04] px-2.5 py-1.5 font-mono text-[12px] leading-snug whitespace-pre-wrap wrap-anywhere text-foreground dark:border-[#4a4d57] dark:bg-black/[0.22] dark:text-[#d6d8de]"
      data-testid={testId}
    >
      {aeStripFormatChars(prompt)}
    </pre>
  );
}

/** Copy prompt: copies the cleaned prompt, the same words its prompt block shows. */
export function AeCopyPrompt({
  prompt,
  className,
  onCopy,
  testId,
}: {
  prompt: string;
  className: string;
  /** Called before the copy, so the caller puts the prompt block on screen. */
  onCopy?: () => void;
  testId: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        onCopy?.();
        void copyText(aeStripFormatChars(prompt)).then(
          () => setCopied(true),
          () => showToast("Could not copy the prompt; open the chat and copy it there."),
        );
      }}
      data-testid={testId}
    >
      {copied ? "Copied" : "Copy prompt"}
    </button>
  );
}

/** One waiting item: tag, words, kind buttons, x, time and Jump; tight, about 4 px a side. */
export function AeWaitingRow({
  item,
  queuedAt,
  nowMs,
  onClear,
}: {
  item: AeWaitingItem;
  /** Where its answer sits in the chat's queue, 1-based; null when none waits there. */
  queuedAt: number | null;
  nowMs: number;
  /** Clear it with a reason (the inbox holds it for Undo). */
  onClear: (reason: AeDismissReason) => void;
}) {
  useAeActionsInFlight();
  const here = useContext(HereChat);
  const [box, setBox] = useState<Box>(null);
  const [asking, setAsking] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const xRef = useRef<HTMLButtonElement>(null);
  // Keep or Escape on the reason chips hands the focus back to x once it is drawn again.
  const [refocusX, setRefocusX] = useState(false);
  useEffect(() => {
    if (!refocusX || asking) return;
    xRef.current?.focus();
    setRefocusX(false);
  }, [refocusX, asking]);
  if (item.kind === "stopped") return <AeStoppedRow item={item} here={here} nowMs={nowMs} />;
  const clearable = aeCanClear(item);
  // A line the queue took and is sending still counts as answered until the list is read again.
  const sending = aeActionInFlight(item.id)?.kind === "answer";
  const tick = queuedAt
    ? `Answered, in your queue (${aeOrdinal(queuedAt)})`
    : item.answered_pending || sending
      ? AE_READING_ANSWER
      : null;
  const answer = (text: string) => {
    try {
      aeAnswerItem(item, text);
      setBox(null);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not queue it; try again.");
    }
  };
  const keep = () => {
    setAsking(false);
    setRefocusX(true);
  };
  const when = item.asked_at ? aeClock(item.asked_at, undefined, nowMs) : "";
  const prompt = item.kind === "run" ? item.more?.trim() : undefined;
  // The server could not send this act with the chat's queue: the item is open again.
  const failed = Boolean(item.queue_error);
  // A merge wait the server read: its facts and Merge for me need the full card.
  const pr = aeMergePr(item.pr);
  // A step or a task with nothing to choose: one line from a 600 px card, wrapping below (5A).
  const oneLine =
    !pr &&
    !tick &&
    !asking &&
    !box &&
    (isStep(item) ||
      item.kind === "secret" ||
      item.kind === "access" ||
      item.kind === "rabbit" ||
      item.kind === "start" ||
      (item.kind === "task" && item.choices.length === 0));
  const since = when && (
    <span
      className={cn(
        "ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground",
        oneLine && "@min-[600px]/row:ml-1",
      )}
    >
      {/* A phone's one-line row drops the word to keep x and Jump on the line. */}
      {oneLine ? <span className="@max-[420px]/row:sr-only">since </span> : "since "}
      {when}
    </span>
  );
  const x = clearable && !asking && !tick && (
    <button
      ref={xRef}
      type="button"
      aria-label={`Clear: ${item.text}`}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md px-1 text-[15px] leading-none text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none max-md:min-h-11",
        // On a one-line row the 44 px tap width comes from a wider hit area, not the drawn box.
        oneLine
          ? "relative max-md:min-w-7 max-md:before:absolute max-md:before:inset-y-0 max-md:before:-inset-x-2 max-md:before:content-['']"
          : "max-md:min-w-11",
        !when && "ml-auto",
      )}
      onClick={() => {
        setBox(null);
        setAsking(true);
      }}
      data-testid="ae-row-x"
    >
      ×
    </button>
  );
  const buttons = (
    <KindButtons
      item={item}
      promptOpen={promptOpen}
      nowMs={nowMs}
      onAnswer={answer}
      onBox={setBox}
      onPrompt={setPromptOpen}
    />
  );
  const failedLine = failed && (
    <p className="mt-1 text-[12.5px] text-red-600 dark:text-red-400" data-testid="ae-row-not-sent">
      Your answer did not send; answer again.
    </p>
  );
  if (oneLine) {
    return (
      <li className="py-1" data-testid="ae-progress-move" data-item={item.id} data-kind={item.kind}>
        <article
          aria-label={item.text}
          className="@container/row flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-amber-500/40 bg-black/[0.03] px-3 py-2 dark:border-[#e8a23a]/40 dark:bg-black/[0.12]"
          data-one-line=""
        >
          <AeKindTag kind={item.kind} />
          <p
            className="m-0 min-w-0 flex-[1_1_calc(100%-60px)] text-sm leading-[1.35] font-semibold wrap-anywhere text-foreground @min-[600px]/row:flex-[1_1_160px] dark:text-[#f1f1f3]"
            data-testid="ae-row-text"
          >
            <AeLinkedText text={item.text} />
          </p>
          <div className="flex flex-[1_1_100%] flex-wrap items-center gap-1.5 @min-[600px]/row:ml-auto @min-[600px]/row:flex-[0_0_auto]">
            {buttons}
            {since}
            {x}
            {item.url &&
              item.kind !== "secret" &&
              item.kind !== "access" &&
              item.kind !== "rabbit" && <RowJump item={item} />}
          </div>
        </article>
      </li>
    );
  }
  return (
    // A mini card: the chat's own question card in small, with every choice, x, time and Jump.
    <li className="py-1" data-testid="ae-progress-move" data-item={item.id} data-kind={item.kind}>
      <article
        aria-label={item.text}
        className={cn(
          "rounded-xl border border-amber-500/40 bg-black/[0.03] px-3 py-2 dark:border-[#e8a23a]/40 dark:bg-black/[0.12]",
          tick && "opacity-60",
        )}
      >
        <div className="flex items-center gap-2">
          <AeKindTag kind={item.kind} />
          {!tick && !asking && <RowExplain item={item} />}
          {since}
          {x}
        </div>
        <p
          className={cn(
            "mt-1.5 mb-0.5 text-sm leading-[1.35] font-semibold wrap-anywhere text-foreground dark:text-[#f1f1f3]",
            tick && "line-through decoration-foreground/35",
          )}
          data-testid="ae-row-text"
        >
          <AeLinkedText text={item.text} />
          {pr && (
            <span
              className="ml-1.5 text-[11.5px] font-normal whitespace-nowrap text-muted-foreground"
              data-testid="ae-row-chat-words"
            >
              ({AE_MERGE_FOR_ME_WORDS})
            </span>
          )}
        </p>
        {failedLine}
        {item.kind === "merge" && item.url && <MergeConflictLine url={item.url} />}
        {tick ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={cn("text-[12.5px]", AMBER)} data-testid="ae-row-tick">
              ✓ {tick}
            </span>
            <span className="flex-1" />
            {item.url && <RowJump item={item} />}
          </div>
        ) : (
          <>
            {!asking && pr && (
              <AeMergeForMe
                pr={pr}
                sessionId={item.session_id}
                nowMs={nowMs}
                onDone={() => answer("Done")}
                onPaste={() => setBox("results")}
                // In its own chat the card is already where Jump would go (as the mockup draws it).
                jump={item.url && item.session_id !== here ? <RowJump item={item} /> : null}
              />
            )}
            {!asking && !pr && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {buttons}
                <span className="flex-1" />
                {item.url && item.kind !== "conflict" && <RowJump item={item} />}
              </div>
            )}
            {prompt && promptOpen && !asking && (
              <div className="mt-1.5">
                <AePromptBlock prompt={prompt} testId="ae-row-prompt" />
              </div>
            )}
            {asking && (
              <div className="mt-1.5 flex">
                <ReasonChips
                  item={item}
                  onPick={(reason) => {
                    setAsking(false);
                    onClear(reason);
                  }}
                  onKeep={keep}
                />
              </div>
            )}
            {box && !asking && (
              <AePasteBox box={box} busy={false} onSend={answer} onClose={() => setBox(null)} />
            )}
          </>
        )}
      </article>
    </li>
  );
}

const isStep = (item: AeWaitingItem) => aeIsStepId(item.id);

/** A merge waiting on the user whose pull request conflicts with its base: one red line. */
function MergeConflictLine({ url }: { url: string }) {
  if (!aeConflictItemFor(useAeWaitingShown(), url)) return null;
  return (
    <p className={cn("mt-0.5 text-[12.5px]", AE_CONFLICT_TEXT)} data-testid="ae-row-merge-conflict">
      Merge conflicts with its base
    </p>
  );
}

/**
 * Explain more on a mini card (3B): a small "?" beside the kind tag on a phone, the words on a
 * desktop. Only a question card takes it; once asked, the chat answers in its own words.
 */
function RowExplain({ item }: { item: AeWaitingItem }) {
  const [asked, setAsked] = useState(false);
  if (!aeWaitingIsCard(item) || item.explain_asked || asked || !item.session_id) return null;
  const ask = () => {
    try {
      aeExplainItem(item);
      setAsked(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not queue it; try again.");
    }
  };
  return (
    <>
      <button
        type="button"
        aria-label="Explain more"
        title="Explain more"
        className={cn(AE_EXPLAIN_Q, "md:hidden")}
        onClick={ask}
        data-testid="ae-row-explain-q"
      >
        ?
      </button>
      <button
        type="button"
        className={cn(AE_EXPLAIN, "py-0.5 text-[12.5px] max-md:hidden")}
        onClick={ask}
        data-testid="ae-row-explain"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-[15px] items-center justify-center rounded-full border-[1.5px] border-current text-[10px] font-bold"
        >
          ?
        </span>
        Explain more
      </button>
    </>
  );
}

/** Jump: a chat link in the app, a pull request in a new tab. */
/** A pop-up is answered where its ApprovalCard shows what it would run: its chat, or the dock's
 * helper card. The row shows only "wants to call Bash", so it offers Open chat, never Allow. */
function PromptActions({ item, here }: { item: AeWaitingItem; here: string | null }) {
  const navigate = useNavigate();
  if (!item.session_id || item.session_id === here) return null;
  return (
    <button
      type="button"
      className={OTHER_BTN}
      onClick={() => navigate(`/c/${encodeURIComponent(item.session_id!)}`)}
      data-testid="ae-row-open-chat"
    >
      Open chat ›
    </button>
  );
}

/** A key or an access request is answered only in its own card: the row leads to it. */
function SecretActions({ item, here }: { item: AeWaitingItem; here: string | null }) {
  const navigate = useNavigate();
  if (!item.session_id) return null;
  const inThisChat = item.session_id === here;
  return (
    <button
      type="button"
      className={OTHER_BTN}
      onClick={() => {
        (item.kind === "access" ? aeOpenAccessCard : aeOpenSecretCard)(item);
        if (!inThisChat) navigate(`/c/${encodeURIComponent(item.session_id!)}`);
      }}
      data-ae-closes-tray=""
      data-testid="ae-row-open-secret"
    >
      {inThisChat ? "Show card ›" : "Open chat ›"}
    </button>
  );
}

/** A rabbit hole check: Keep going here; parking or handing off waits in the chat's own card. */
function RabbitActions({ item, here }: { item: AeWaitingItem; here: string | null }) {
  const navigate = useNavigate();
  const { press, busy, error } = useAeRabbitPress(item.session_id ?? "");
  if (!item.session_id) return null;
  return (
    <>
      <button
        type="button"
        className={MAIN_BTN}
        disabled={busy}
        onClick={() => void press("keep")}
        data-testid="ae-row-keep-going"
      >
        Keep going
      </button>
      {item.session_id !== here && (
        <button
          type="button"
          className={OTHER_BTN}
          onClick={() => navigate(`/c/${encodeURIComponent(item.session_id!)}`)}
          data-ae-closes-tray=""
        >
          Open chat ›
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </>
  );
}

function RowJump({ item }: { item: AeWaitingItem }) {
  const external = /^https?:/.test(item.url);
  return (
    <Link
      to={item.url}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      aria-label={`Jump: ${item.text}`}
      className={cn(JUMP, "inline-flex items-center max-md:min-h-11")}
      data-testid="ae-progress-move-jump"
    >
      Jump ›
    </Link>
  );
}

interface PendingClear {
  item: AeWaitingItem;
  reason: AeDismissReason;
  timer: number;
  /** Set once the clear is queued, so a late timer or a second commit cannot queue it twice. */
  done: boolean;
  /** The row drawn after it (or before it, when last): the focus goes there when Undo ends. */
  nextId: string | null;
}

/** Focus a row's x, found by its item id; false when that row is not drawn. */
function focusRowX(root: HTMLElement | null, itemId: string): boolean {
  const rows = root?.querySelectorAll<HTMLElement>('[data-testid="ae-progress-move"]') ?? [];
  const row = [...rows].find((el) => el.dataset.item === itemId);
  const x = row?.querySelector<HTMLButtonElement>('[data-testid="ae-row-x"]');
  x?.focus();
  return Boolean(x);
}

/**
 * The inbox: every waiting item by chat, stopped chats first with a red mark. A clear hides its
 * row and shows a toast with Undo for 8 seconds, held only here; then its line is queued in the
 * chat. Leaving the page or closing the box drops a clear still waiting on Undo. Embedded, it is
 * only the rows and the toast (no box, no heading), for this chat's steps inside its one list.
 */
export function AeWaitingInbox({
  items,
  sessionId,
  nowMs,
  embedded = false,
  byChat = false,
}: {
  items: readonly AeWaitingItem[];
  sessionId?: string | null;
  nowMs: number;
  /** Rows only, inside the Waiting on you list, which gives the heading. */
  embedded?: boolean;
  /** The master chat's inbox: a line per chat that opens its items (1B). */
  byChat?: boolean;
}) {
  const queued = useChatStore((s) => s.queuedMessages);
  useAeActionsInFlight();
  const [pending, setPending] = useState<PendingClear | null>(null);
  const pendingRef = useRef<PendingClear | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** A row id whose x takes the focus, or "" for the heading. */
  const [refocus, setRefocus] = useState<string | null>(null);
  const commit = (clear: PendingClear | null) => {
    if (!clear || clear.done) return;
    clear.done = true;
    window.clearTimeout(clear.timer);
    aeClearItem(clear.item, clear.reason);
  };
  // Leaving the page or closing the box posts a clear still waiting on Undo: Undo is the only
  // way to take one back, and every other tab reads it from the server.
  useEffect(() => {
    const flush = () => {
      const was = pendingRef.current;
      if (!was) return;
      commit(was);
      pendingRef.current = null;
      setPending(null);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  // A reason pick moves the focus to the toast's Undo.
  useEffect(() => {
    if (pending) undoRef.current?.focus();
  }, [pending]);
  // Undo hands the focus to the restored row's x; a timed-out toast to the next row's x, else
  // the heading.
  useEffect(() => {
    if (refocus === null) return;
    if (!refocus || !focusRowX(sectionRef.current, refocus)) headingRef.current?.focus();
    setRefocus(null);
  }, [refocus]);
  const visible = items.filter(
    (item) =>
      item.id !== pending?.item.id &&
      !aeQueuedClear(item, queued) &&
      !/dismiss$/.test(aeActionInFlight(item.id)?.kind ?? ""),
  );
  const groups = aeInboxGroups(visible, sessionId);
  const clear = (item: AeWaitingItem, reason: AeDismissReason) => {
    commit(pendingRef.current);
    const order = groups.flatMap((g) => g.items.map((i) => i.id));
    const at = order.indexOf(item.id);
    const next: PendingClear = {
      item,
      reason,
      done: false,
      nextId: order[at + 1] ?? order[at - 1] ?? null,
      timer: window.setTimeout(() => {
        commit(next);
        if (pendingRef.current === next) {
          // The Undo button goes with the toast: its focus moves on rather than to the page.
          const hadFocus = document.activeElement === undoRef.current;
          pendingRef.current = null;
          setPending(null);
          if (hadFocus) setRefocus(next.nextId ?? "");
        }
      }, AE_UNDO_MS),
    };
    pendingRef.current = next;
    setPending(next);
  };
  const undo = () => {
    const was = pendingRef.current;
    if (!was) return;
    was.done = true;
    window.clearTimeout(was.timer);
    pendingRef.current = null;
    setPending(null);
    setRefocus(was.item.id);
  };
  if (visible.length === 0 && !pending) return null;
  const many = !embedded && (groups.length > 1 || groups.some((g) => !g.current));
  return (
    <HereChat.Provider value={sessionId ?? null}>
      <section
        ref={sectionRef}
        aria-label={embedded ? "Steps on you" : "Your move"}
        data-testid={embedded ? "ae-q-steps" : "ae-progress-your-move"}
        className={
          embedded
            ? "mt-1"
            : "mt-2.5 mb-1 rounded-xl border border-warning/40 bg-warning/[0.08] px-[11px] py-[6px] dark:border-[#e8a23a]/50 dark:bg-[#e8a23a]/[0.07]"
        }
      >
        {visible.length > 0 && !embedded && (
          <h3
            ref={headingRef}
            tabIndex={-1}
            className={cn(
              "mb-0.5 text-[11.5px] font-normal tracking-wider uppercase focus:outline-none",
              AMBER,
            )}
          >
            {aeInboxTitle(visible.length, groups.length)}
          </h3>
        )}
        {byChat && !embedded ? (
          <ByChat groups={groups} queued={queued} nowMs={nowMs} onClear={clear} />
        ) : (
          groups.map((group) => (
            <Group
              key={group.sessionId}
              group={group}
              heading={many}
              queued={queued}
              nowMs={nowMs}
              onClear={clear}
            />
          ))
        )}
        {pending && (
          <div
            role="status"
            className="mt-1.5 flex items-center gap-3 rounded-[9px] border border-border bg-background px-3 py-1.5 text-[13px] dark:border-[#4a4d57] dark:bg-[#1f2026]"
            data-testid="ae-inbox-toast"
          >
            <span className="flex-1">{aeClearedText(pending.reason)}</span>
            <button
              ref={undoRef}
              type="button"
              className="cursor-pointer font-semibold text-link hover:underline focus-visible:underline focus-visible:outline-none"
              onClick={undo}
              data-testid="ae-inbox-undo"
            >
              Undo
            </button>
          </div>
        )}
      </section>
    </HereChat.Provider>
  );
}

function Group({
  group,
  heading,
  queued,
  nowMs,
  onClear,
}: {
  group: AeInboxGroup;
  heading: boolean;
  queued: Parameters<typeof aeQueuedPosition>[1];
  nowMs: number;
  onClear: (item: AeWaitingItem, reason: AeDismissReason) => void;
}) {
  // A stopped row carries its own dot and title, so a chat of only that needs no heading; a rule
  // parts it from the row above, as the rows of one list.
  const onlyStopped = group.items.every((item) => item.kind === "stopped");
  return (
    <div
      data-testid="ae-inbox-group"
      data-stopped={group.stopped ? "" : undefined}
      className={onlyStopped ? "border-t border-foreground/10 first-of-type:border-t-0" : undefined}
    >
      {heading && !onlyStopped && (
        <div className="mt-1.5 mb-px flex items-center gap-2 text-xs text-foreground/80 first:mt-0 dark:text-[#c9ccd4]">
          <span
            aria-hidden="true"
            className={cn(
              "inline-block size-2 shrink-0 rounded-full",
              group.stopped ? "bg-red-500" : "bg-amber-500 dark:bg-[#e8a23a]",
            )}
          />
          <b className="truncate font-semibold">{group.title}</b>
          {group.stopped && (
            <span className="text-[11.5px] whitespace-nowrap text-red-600 dark:text-red-400">
              stopped on you
            </span>
          )}
        </div>
      )}
      <ul>
        {group.items.map((item) => (
          <AeWaitingRow
            key={item.id}
            item={item}
            queuedAt={aeQueuedPosition(item, queued)}
            nowMs={nowMs}
            onClear={(reason) => onClear(item, reason)}
          />
        ))}
      </ul>
    </div>
  );
}

/** The inbox's width at which the chats list sits beside the open chat's items (1B). */
const BY_CHAT_WIDE_PX = 720;

/** Whether the element is at least `at` px wide; the ref is a callback, so a swapped element is watched. */
function useWide(at: number): [boolean, (el: HTMLElement | null) => void] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const check = () => setWide(el.clientWidth >= at);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, at]);
  return [wide, setEl];
}

const CHEVRON_RIGHT = "M9 6l6 6l-6 6";
const CHEVRON_DOWN = "M6 9l6 6l6 -6";

/**
 * The master chat's inbox, grouped by chat: a line per chat with what waits there and a count.
 * Narrow, a line opens its items under it; from 720 px the lines sit left of the open chat's.
 */
function ByChat({
  groups,
  queued,
  nowMs,
  onClear,
}: {
  groups: readonly AeInboxGroup[];
  queued: Parameters<typeof aeQueuedPosition>[1];
  nowMs: number;
  onClear: (item: AeWaitingItem, reason: AeDismissReason) => void;
}) {
  const [wide, ref] = useWide(BY_CHAT_WIDE_PX);
  const detailId = useId();
  // Undefined: nothing picked yet, so the first chat is open; null: every line folded.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const found = groups.find((g) => g.sessionId === picked);
  const open = found ?? (picked === undefined || wide ? groups[0] : undefined);
  const rows = (group: AeInboxGroup) =>
    group.items.map((item) => (
      <AeWaitingRow
        key={item.id}
        item={item}
        queuedAt={aeQueuedPosition(item, queued)}
        nowMs={nowMs}
        onClear={(reason) => onClear(item, reason)}
      />
    ));
  const line = (group: AeInboxGroup, index: number) => {
    const isOpen = open?.sessionId === group.sessionId;
    return (
      <ChatLine
        key={group.sessionId}
        group={group}
        first={index === 0}
        open={isOpen}
        wide={wide}
        controls={isOpen ? detailId : undefined}
        onClick={() => setPicked(isOpen && !wide ? null : group.sessionId)}
      />
    );
  };
  // One tree at every width, so rows keep their state across 720 px: narrow, each chat's items
  // open under its line; wide, the lines fill column one and the open chat's items column two.
  // The last row takes the detail's spare height, so the lines stay packed at the top.
  return (
    <div
      ref={ref}
      className="@container/bychat"
      data-testid="ae-inbox-by-chat"
      data-wide={wide ? "" : undefined}
    >
      <div
        className="@min-[720px]/bychat:grid @min-[720px]/bychat:grid-cols-[300px_1fr] @min-[720px]/bychat:gap-x-[14px]"
        style={{ gridTemplateRows: `repeat(${groups.length}, auto) 1fr` }}
      >
        {groups.map((group, index) => (
          <div
            key={group.sessionId}
            className="@min-[720px]/bychat:contents"
            data-testid="ae-inbox-group"
            data-stopped={group.stopped ? "" : undefined}
          >
            <div className="@min-[720px]/bychat:col-start-1">{line(group, index)}</div>
            {open?.sessionId === group.sessionId && (
              <div
                id={detailId}
                style={{ gridRow: `1 / span ${groups.length + 1}` }}
                className="mb-1.5 ml-[9px] border-l-2 border-[#d4972a] pl-4 @min-[720px]/bychat:col-start-2 @min-[720px]/bychat:m-0 @min-[720px]/bychat:border-0 @min-[720px]/bychat:p-0"
                data-testid="ae-inbox-chat-detail"
              >
                <div className="hidden items-baseline justify-between gap-2 pt-2 @min-[720px]/bychat:flex">
                  <b className="min-w-0 truncate text-[13.5px] font-semibold">{group.title}</b>
                  {group.sessionId && (
                    <Link
                      to={`/c/${encodeURIComponent(group.sessionId)}`}
                      className="shrink-0 text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      data-testid="ae-inbox-open-chat"
                    >
                      Open chat ›
                    </Link>
                  )}
                </div>
                <ul>{rows(group)}</ul>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One chat's line: its dot, name, what waits there, a red mark, the count and a chevron. */
function ChatLine({
  group,
  first,
  open,
  wide,
  controls,
  onClick,
}: {
  group: AeInboxGroup;
  first: boolean;
  open: boolean;
  wide: boolean;
  controls?: string;
  onClick: () => void;
}) {
  const { line, mark } = aeChatSummary(group);
  return (
    <button
      type="button"
      aria-expanded={wide ? undefined : open}
      aria-pressed={wide ? open : undefined}
      aria-controls={controls}
      className={cn(
        "flex min-h-[52px] w-full cursor-pointer items-center gap-2.5 border-0 px-1.5 py-2 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        !first && "border-t border-foreground/10",
        wide && open && "rounded-[10px] border border-foreground/[0.22] bg-background",
      )}
      onClick={onClick}
      data-testid="ae-inbox-chat-line"
      data-open={open ? "" : undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-[5px] size-2 shrink-0 self-start rounded-full",
          group.stopped ? "bg-red-500" : "bg-amber-500 dark:bg-[#e8a23a]",
        )}
      />
      <span className="min-w-0 flex-1">
        <b className="block text-[13.5px] leading-snug font-semibold wrap-anywhere">
          {group.title}
        </b>
        <span className="text-xs text-muted-foreground">{line}</span>
        {mark && (
          <span className="ml-1.5 text-[11.5px] whitespace-nowrap text-red-600 dark:text-red-400">
            {mark}
          </span>
        )}
      </span>
      <span
        className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-foreground/30 bg-background px-1.5 text-[11.5px] font-bold"
        aria-label={`${group.items.length} waiting`}
      >
        {group.items.length}
      </span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-3.5 shrink-0 fill-none stroke-current stroke-2 text-muted-foreground"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={open && !wide ? CHEVRON_DOWN : CHEVRON_RIGHT} />
      </svg>
    </button>
  );
}
