// Everything waiting on the user, as one list of rows (omnigent-ae, 2026-12-10). The same row
// draws in the tray's Your move box for every chat: a kind tag, the buttons that fit its kind
// (Open page and Paste vote line on a vote, Copy prompt and Paste results on a desktop run, the
// first choice on a decision, Done on a task), x to clear it with a reason, and Jump. Every line
// the chat must read goes through the chat's own queue (`aeDeliver`).

import { AE_KIND_TONE, AE_KIND_TONE_AMBER } from "@/lib/aeWaitingKindTone";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { aeClock } from "@/lib/aeProgress";
import {
  AE_DISMISS_REASONS,
  AE_UNDO_MS,
  type AeDismissReason,
  aeClearedText,
  aeOrdinal,
  aeQueuedPosition,
  dismissAeItem,
} from "@/lib/aeWaitingActions";
import {
  AE_WAITING_QUERY_KEY,
  AeCardAnswerError,
  type AeWaitingItem,
  aeWaitingKindLabel,
} from "@/lib/aeWaitingCards";
import {
  type AeInboxGroup,
  aeAnswerItem,
  aeDeliver,
  aeForgetGoneRows,
  aeInboxGroups,
  aeInboxTitle,
  aeMarkRow,
  aeRowMark,
  useAeRowMarks,
} from "@/lib/aeWaitingInbox";
import { copyText } from "@/lib/clipboard";
import { Link, useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";

const AMBER = "text-amber-700 dark:text-[#e8a23a]";
const SMALL_BTN =
  "inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[7px] border border-border bg-foreground/5 px-[9px] py-px text-[12.5px] font-semibold text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const PRIMARY_BTN =
  "border-brand-accent bg-brand-accent text-white hover:bg-brand-accent/85 dark:border-brand-accent dark:bg-brand-accent dark:text-white dark:hover:bg-brand-accent/85";
const QUIET_BTN =
  "bg-transparent font-medium text-muted-foreground dark:bg-transparent dark:text-[#c9ccd4]";
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none";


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
  busy,
  onAnswer,
  onBox,
}: {
  item: AeWaitingItem;
  busy: boolean;
  onAnswer: (text: string) => void;
  onBox: (box: Box) => void;
}) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const isStep = item.id.startsWith("step:");
  if (item.kind === "merge" || item.kind === "stopped") return null;
  if (item.kind === "vote") {
    return (
      <span className="inline-flex flex-wrap gap-[5px]">
        {item.page && item.session_id && (
          <button
            type="button"
            className={SMALL_BTN}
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
          className={SMALL_BTN}
          disabled={busy}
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
      <span className="inline-flex flex-wrap gap-[5px]">
        {item.more && (
          <button
            type="button"
            className={SMALL_BTN}
            onClick={() =>
              void copyText(item.more!).then(
                () => setCopied(true),
                () => showToast("Could not copy the prompt; open the chat and copy it there."),
              )
            }
            data-testid="ae-row-copy-prompt"
          >
            {copied ? "Copied" : "Copy prompt"}
          </button>
        )}
        <button
          type="button"
          className={SMALL_BTN}
          disabled={busy}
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
      <span className="inline-flex flex-wrap gap-[5px]">
        <button
          type="button"
          className={SMALL_BTN}
          disabled={busy}
          onClick={() => onAnswer("Done")}
          data-testid="ae-row-done"
        >
          Done
        </button>
        <button
          type="button"
          className={SMALL_BTN}
          disabled={busy}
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
          className={SMALL_BTN}
          disabled={busy}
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
        className={SMALL_BTN}
        onClick={() => navigate(item.url)}
        data-testid="ae-row-open"
      >
        {item.kind === "look" ? "Open" : "Answer"}
      </button>
    );
  }
  const first = item.choices[0];
  return (
    <button
      type="button"
      className={cn(SMALL_BTN, PRIMARY_BTN, "max-w-[14rem] truncate")}
      disabled={busy}
      title={item.choice_details?.[0] || first}
      onClick={() => onAnswer(first)}
      data-testid="ae-row-choice"
    >
      {first}
    </button>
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
          className="cursor-pointer rounded-full border border-border px-2.5 py-px text-[12.5px] whitespace-nowrap text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none dark:border-[#6b6f7a]"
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
  const queryClient = useQueryClient();
  useAeRowMarks();
  const mark = aeRowMark(item.id);
  const [box, setBox] = useState<Box>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const clearable = item.kind !== "merge" && item.kind !== "stopped";
  const sent = mark && "sent" in mark ? mark.sent : null;
  const tick = queuedAt
    ? `Answered, in your queue (${aeOrdinal(queuedAt)})`
    : sent
      ? sent
      : item.answered_pending
        ? "Answered, the chat reads it next"
        : null;
  const answer = (text: string) => {
    if (busy) return;
    setBusy(true);
    aeAnswerItem(item, text)
      .then(() => {
        setBox(null);
        aeMarkRow(
          item.id,
          { sent: item.kind === "run" || text.length > 40 ? "Results sent, chat reads them next" : "Sent, the chat reads it next" },
        );
        void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
      })
      .catch((error: unknown) => {
        if (error instanceof AeCardAnswerError && error.answered) {
          void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
          return;
        }
        showToast(error instanceof Error ? error.message : "Could not send it; try again.");
      })
      .finally(() => setBusy(false));
  };
  const when = item.asked_at ? aeClock(item.asked_at, undefined, nowMs) : "";
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/60 py-1 text-[13px] first:border-t-0 dark:border-white/[0.07]",
        tick && "opacity-60",
      )}
      data-testid="ae-progress-move"
      data-item={item.id}
      data-kind={item.kind}
    >
      <span
        className={cn(
          "min-w-[8rem] flex-1 truncate text-foreground dark:text-[#ecebef]",
          tick && "line-through decoration-foreground/35",
        )}
        title={item.text}
      >
        <AeKindTag kind={item.kind} className="mr-1.5 align-[1px]" />
        {item.text}
      </span>
      {tick ? (
        <span
          className={cn("text-[12.5px] whitespace-nowrap", sent && !queuedAt ? "text-emerald-600 dark:text-emerald-400" : AMBER)}
          data-testid="ae-row-tick"
        >
          ✓ {tick}
        </span>
      ) : (
        <>
          {!asking && (
            <KindButtons item={item} busy={busy} onAnswer={answer} onBox={setBox} />
          )}
          {clearable && !asking && (
            <button
              type="button"
              aria-label={`Clear: ${item.text}`}
              aria-expanded={false}
              className="shrink-0 cursor-pointer rounded-md px-1 text-[15px] leading-none text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              onClick={() => {
                setBox(null);
                setAsking(true);
              }}
              data-testid="ae-row-x"
            >
              ×
            </button>
          )}
          {when && (
            <span className={cn("text-[13px] whitespace-nowrap", AMBER)}>since {when}</span>
          )}
          {!asking && item.url && <RowJump item={item} />}
          {asking && (
            <ReasonChips
              item={item}
              onPick={(reason) => {
                setAsking(false);
                onClear(reason);
              }}
              onKeep={() => setAsking(false)}
            />
          )}
          {box && !asking && (
            <AePasteBox box={box} busy={busy} onSend={answer} onClose={() => setBox(null)} />
          )}
        </>
      )}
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
      className={JUMP}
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
}

/** Send a clear now: the server records it and hands back the line for the chat. */
function sendClear({ item, reason }: { item: AeWaitingItem; reason: AeDismissReason }) {
  const post = dismissAeItem(item, reason);
  if (!post || !item.session_id) return;
  const sessionId = item.session_id;
  void post.then(
    (line) => aeDeliver(sessionId, line),
    (error: unknown) => {
      if (error instanceof AeCardAnswerError && error.answered) return;
      aeMarkRow(item.id, null);
      showToast(error instanceof Error ? error.message : "Could not clear it; try again.");
    },
  );
}

/**
 * The inbox: every waiting item by chat, stopped chats first with a red mark. A clear hides its
 * row and shows a toast with Undo for 8 seconds, then is sent; leaving the page or closing the
 * box sends it at once.
 */
export function AeWaitingInbox({
  items,
  sessionId,
  nowMs,
}: {
  items: readonly AeWaitingItem[];
  sessionId?: string | null;
  nowMs: number;
}) {
  const queryClient = useQueryClient();
  const queued = useChatStore((s) => s.queuedMessages);
  useAeRowMarks();
  const [pending, setPending] = useState<PendingClear | null>(null);
  const pendingRef = useRef<PendingClear | null>(null);
  pendingRef.current = pending;
  const ids = new Set(items.map((item) => item.id));
  const idsKey = [...ids].join("\n");
  useEffect(() => {
    aeForgetGoneRows(new Set(idsKey ? idsKey.split("\n") : []));
  }, [idsKey]);
  const commit = (clear: PendingClear | null) => {
    if (!clear) return;
    window.clearTimeout(clear.timer);
    sendClear(clear);
    void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  // Leaving the page or closing the box sends a clear still waiting on Undo.
  useEffect(() => {
    const flush = () => {
      commitRef.current(pendingRef.current);
      pendingRef.current = null;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const visible = items.filter((item) => {
    const mark = aeRowMark(item.id);
    return !(mark && "cleared" in mark);
  });
  const groups = aeInboxGroups(visible, sessionId);
  const clear = (item: AeWaitingItem, reason: AeDismissReason) => {
    commit(pendingRef.current);
    aeMarkRow(item.id, { cleared: true });
    const next: PendingClear = {
      item,
      reason,
      timer: window.setTimeout(() => {
        if (pendingRef.current !== next) return;
        commit(next);
        pendingRef.current = null;
        setPending(null);
      }, AE_UNDO_MS),
    };
    pendingRef.current = next;
    setPending(next);
  };
  const undo = () => {
    const was = pendingRef.current;
    if (!was) return;
    window.clearTimeout(was.timer);
    aeMarkRow(was.item.id, null);
    pendingRef.current = null;
    setPending(null);
  };
  if (visible.length === 0 && !pending) return null;
  const many = groups.length > 1 || groups.some((g) => !g.current);
  return (
    <section
      aria-label="Your move"
      data-testid="ae-progress-your-move"
      className="mt-2.5 mb-1 rounded-xl border border-warning/40 bg-warning/[0.08] px-[11px] py-[6px] dark:border-[#e8a23a]/50 dark:bg-[#e8a23a]/[0.07]"
    >
      {visible.length > 0 && (
        <h3
          className={cn(
            "mb-0.5 text-[11.5px] font-normal tracking-wider uppercase",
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
