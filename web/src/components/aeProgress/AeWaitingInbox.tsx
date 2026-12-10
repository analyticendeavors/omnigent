// Everything waiting on the user, as one list of mini cards (omnigent-ae, 2026-12-10). The same
// card draws in the tray's Your move box for every chat: a kind tag, the time, x to clear it with
// a reason, the question in full, the buttons that fit its kind (Open page and Paste vote line on
// a vote, Show and Copy prompt and Paste results on a desktop run, every choice on a decision,
// Done on a task) and Jump.
// Every line the chat must read is queued in the chat (`aeDeliver`); the server hears of it only
// when the line sends, so a line deleted from the queue leaves the row answerable.

import { AE_KIND_TONE, AE_KIND_TONE_AMBER } from "@/lib/aeWaitingKindTone";
import { useEffect, useId, useRef, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { aeClock } from "@/lib/aeProgress";
import { aeActionInFlight, useAeActionsInFlight } from "@/lib/aeQueuedActions";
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
import { type AeWaitingItem, aeWaitingKindLabel } from "@/lib/aeWaitingCards";
import {
  type AeInboxGroup,
  aeAnswerItem,
  aeClearItem,
  aeInboxGroups,
  aeInboxTitle,
} from "@/lib/aeWaitingInbox";
import { copyText } from "@/lib/clipboard";
import { Link, useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";
import { aeRecommendedIndex } from "@/lib/aeChoiceLook";

const AMBER = "text-amber-700 dark:text-[#e8a23a]";
const SMALL_BTN =
  "max-md:min-h-11 inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[7px] border border-border bg-foreground/5 px-[9px] py-px text-[12.5px] font-semibold text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const PRIMARY_BTN =
  "border-brand-accent bg-brand-accent text-white hover:bg-brand-accent/85 dark:border-brand-accent dark:bg-brand-accent dark:text-white dark:hover:bg-brand-accent/85";
const QUIET_BTN =
  "bg-transparent font-medium text-muted-foreground dark:bg-transparent dark:text-[#c9ccd4]";
// A phone gives Jump a 44 px square to tap, the words centred in it.
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";
// A mini card's buttons: the question card's size, 44 px tall on a phone.
const ROW_BTN =
  "inline-flex max-w-full cursor-pointer items-center rounded-lg border border-border bg-foreground/5 px-[11px] py-1 text-left text-[13px] font-semibold wrap-anywhere text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 max-md:min-h-11 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const RING = "border-brand-accent shadow-[0_0_0_1px_var(--brand-accent)] dark:border-brand-accent";
const BADGE =
  "ml-1.5 inline-block rounded-full border border-brand-accent/60 bg-brand-accent/[0.18] px-[7px] align-[1px] text-[10.5px] leading-[17px] font-bold tracking-[0.02em] text-pink-700 dark:text-[#f9a8d4]";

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

/** The buttons a row's kind takes, before its x and Jump. */
function KindButtons({
  item,
  promptOpen,
  onAnswer,
  onBox,
  onPrompt,
}: {
  item: AeWaitingItem;
  promptOpen: boolean;
  onAnswer: (text: string) => void;
  onBox: (box: Box) => void;
  onPrompt: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const isStep = item.id.startsWith("step:");
  if (item.kind === "merge" || item.kind === "stopped") return null;
  if (item.kind === "vote") {
    return (
      <span className="contents">
        {item.page && item.session_id && (
          <button
            type="button"
            className={ROW_BTN}
            onClick={() =>
              navigate(
                `/c/${encodeURIComponent(item.session_id!)}?file=${encodeURIComponent(item.page!)}`,
              )
            }
            data-testid="ae-row-open-page"
          >
            Open page
          </button>
        )}
        <button
          type="button"
          className={ROW_BTN}
          onClick={() => onBox("vote")}
          data-testid="ae-row-paste-vote"
        >
          Paste vote line
        </button>
      </span>
    );
  }
  if (item.kind === "run") {
    return (
      <span className="contents">
        {item.more?.trim() && (
          <>
            <button
              type="button"
              className={cn(ROW_BTN, QUIET_BTN)}
              aria-expanded={promptOpen}
              onClick={() => onPrompt(!promptOpen)}
              data-testid="ae-row-show-prompt"
            >
              {promptOpen ? "Hide prompt" : "Show prompt"}
            </button>
            <AeCopyPrompt
              prompt={item.more.trim()}
              className={ROW_BTN}
              onCopy={() => onPrompt(true)}
              testId="ae-row-copy-prompt"
            />
          </>
        )}
        <button
          type="button"
          className={ROW_BTN}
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
          className={ROW_BTN}
          onClick={() => onAnswer("Done")}
          data-testid="ae-row-done"
        >
          Done
        </button>
        <button
          type="button"
          className={ROW_BTN}
          onClick={() => onBox("results")}
          data-testid="ae-row-paste-results"
        >
          Paste results
        </button>
      </span>
    );
  }
  if (item.kind === "look" || item.choices.length === 0) {
    if (item.kind === "task") {
      return (
        <button
          type="button"
          className={ROW_BTN}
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
        className={ROW_BTN}
        onClick={() => navigate(item.url)}
        data-testid="ae-row-open"
      >
        {item.kind === "look" ? "Open" : "Answer"}
      </button>
    );
  }
  // Every choice, as on the chat's own card; only the asker's recommended one is pink.
  const recommended = aeRecommendedIndex(item, item.choices);
  return (
    <>
      {item.choices.map((choice, index) => (
        <button
          // oxlint-disable-next-line no-array-index-key -- the card's own order, never reordered
          key={index}
          type="button"
          className={cn(ROW_BTN, index === recommended && RING)}
          title={item.choice_details?.[index] || undefined}
          onClick={() => onAnswer(choice)}
          data-testid="ae-row-choice"
        >
          {choice}
          {index === recommended && <span className={BADGE}>Recommended</span>}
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
          className={cn(SMALL_BTN, PRIMARY_BTN)}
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
  const clearable = aeCanClear(item);
  // A line the queue took and is sending still counts as answered until the list is read again.
  const sending = aeActionInFlight(item.id)?.kind === "answer";
  const tick = queuedAt
    ? `Answered, in your queue (${aeOrdinal(queuedAt)})`
    : item.answered_pending || sending
      ? "Answered, the chat reads it next"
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
          {when && (
            <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
              since {when}
            </span>
          )}
          {clearable && !asking && !tick && (
            <button
              ref={xRef}
              type="button"
              aria-label={`Clear: ${item.text}`}
              className={cn(
                "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md px-1 text-[15px] leading-none text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none max-md:min-h-11 max-md:min-w-11",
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
          )}
        </div>
        <p
          className={cn(
            "mt-1.5 mb-0.5 text-sm leading-[1.35] font-semibold wrap-anywhere text-foreground dark:text-[#f1f1f3]",
            tick && "line-through decoration-foreground/35",
          )}
          data-testid="ae-row-text"
        >
          {item.text}
        </p>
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
            {!asking && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <KindButtons
                  item={item}
                  promptOpen={promptOpen}
                  onAnswer={answer}
                  onBox={setBox}
                  onPrompt={setPromptOpen}
                />
                <span className="flex-1" />
                {item.url && <RowJump item={item} />}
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

/** Jump: a chat link in the app, a pull request in a new tab. */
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
}: {
  items: readonly AeWaitingItem[];
  sessionId?: string | null;
  nowMs: number;
  /** Rows only, inside the Waiting on you list, which gives the heading. */
  embedded?: boolean;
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
  // Leaving the page (a back-forward cache stores it as it is) or closing the box drops a clear
  // still waiting on Undo: nothing is queued, and a restored page shows the row with no toast.
  useEffect(() => {
    const drop = () => {
      const was = pendingRef.current;
      if (!was) return;
      was.done = true;
      window.clearTimeout(was.timer);
      pendingRef.current = null;
      setPending(null);
    };
    window.addEventListener("pagehide", drop);
    return () => {
      window.removeEventListener("pagehide", drop);
      drop();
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
      {groups.map((group) => (
        <Group
          key={group.sessionId}
          group={group}
          heading={many}
          queued={queued}
          nowMs={nowMs}
          onClear={clear}
        />
      ))}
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
  return (
    <div data-testid="ae-inbox-group" data-stopped={group.stopped ? "" : undefined}>
      {heading && (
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
