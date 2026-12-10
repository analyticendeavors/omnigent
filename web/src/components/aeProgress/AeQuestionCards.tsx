// This chat's open questions, answered in place: the newest as a full card (kind, time, words,
// pictures, choices, a reply box, Jump), every other one as an "Also waiting" row whose Answer
// opens it as the full card. An answer posts into the chat; the waiting list then refetches.

import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ChatImageResult } from "@/lib/aeChatImageCache";
import {
  AE_CARD_ANSWER_MAX,
  AE_WAITING_QUERY_KEY,
  type AeCardOutcome,
  type AeWaitingItem,
  type AeWaitingPicture,
  AeCardAnswerError,
  aeAcquireWaitingPicture,
  aeCardAnswerPending,
  aeQuestionParts,
  aeSetCardHold,
  aeSetCardOutcome,
  aeWaitingKindLabel,
  aeWaitingPictureName,
  aeWaitingWhen,
  answerAeCardOnce,
  useAeCardOutcome,
} from "@/lib/aeWaitingCards";
import { showToast } from "@/components/ui/toast";
import { AePasteBox, type Box } from "@/components/aeProgress/AeWaitingInbox";
import { explainAeCard } from "@/lib/aeWaitingActions";
import { aeAnswerItem, aeDeliver } from "@/lib/aeWaitingInbox";
import { AE_KIND_TONE, AE_KIND_TONE_AMBER } from "@/lib/aeWaitingKindTone";
import { copyText } from "@/lib/clipboard";
import { useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";

const AMBER_TEXT = "text-amber-700 dark:text-[#e8a23a]";
const CAPTION = "text-[11px] font-normal tracking-[0.08em] text-muted-foreground uppercase";
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none";
// A choice wraps inside the card rather than running past a phone's edge.
const BTN =
  "inline-flex max-w-full cursor-pointer items-center rounded-lg border border-border bg-foreground/5 px-[11px] py-1 text-left text-[13px] font-semibold wrap-anywhere text-foreground hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const PRIMARY =
  "border-brand-accent bg-brand-accent text-white hover:bg-brand-accent/85 dark:border-brand-accent dark:bg-brand-accent dark:text-white dark:hover:bg-brand-accent/85";
const TILE =
  "cursor-pointer rounded-lg border border-border bg-foreground/5 px-[11px] py-1.5 text-left text-foreground wrap-anywhere hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#4a4d57] dark:bg-[#2b2d35] dark:text-[#f1f1f3] dark:hover:bg-[#363944]";
const TILE_PRIMARY =
  "border-brand-accent bg-brand-accent text-white hover:bg-brand-accent/85 dark:border-brand-accent dark:bg-brand-accent dark:text-white dark:hover:bg-brand-accent/85";
// One column on a phone-wide card; side by side once the card has room.
const TILE_COLS: Record<number, string> = {
  1: "",
  2: "@min-[440px]/card:grid-cols-2",
  3: "@min-[440px]/card:grid-cols-3",
};
const tileCols = (n: number) => (n === 2 || n === 4 ? 2 : Math.min(n, 3));
const EXPLAIN =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-transparent px-2.5 py-1 text-[13px] font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50 dark:border-[#4a4d57] dark:text-[#c9ccd4]";
/** The choice a `task` card offers when its asker gave none. */
const TASK_DONE = "Done";

function KindTag({ kind }: { kind: string }) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-[4px] border px-[5px] text-[10.5px] leading-4 font-bold tracking-[0.06em]",
        AE_KIND_TONE[kind] ?? AE_KIND_TONE_AMBER,
      )}
      data-testid="ae-q-kind"
    >
      {aeWaitingKindLabel(kind)}
    </span>
  );
}

/** A card's choices: its own, or Done for a task that offers none. */
function choicesOf(item: AeWaitingItem): string[] {
  return item.choices.length === 0 && item.kind === "task" ? [TASK_DONE] : item.choices;
}

/**
 * The "Waiting on you" section: `items` are one chat's open questions, newest first
 * (`aeChatQuestions`). The open card, typed replies and kept refusals belong to `sessionId`'s
 * chat and start over when the chat changes; an answer's outcome is kept by card id
 * (`useAeCardOutcome`), so it outlives the pane and a chat switch. A card answered elsewhere
 * under a typed reply, or kept with a refusal, is held for the chat (`useAeCardHold`) while the
 * section is open, so the pane stays open on it after the list drops it.
 */
export function AeQuestionCards({
  items,
  sessionId,
}: {
  items: readonly AeWaitingItem[];
  sessionId: string;
}) {
  return <Section key={sessionId} items={items} sessionId={sessionId} />;
}

/**
 * The card opened in full is pinned, so a poll never swaps it under the reader; a card answered
 * elsewhere stays, read-only, while a reply is typed for it, until Dismiss.
 */
function Section({ items, sessionId }: { items: readonly AeWaitingItem[]; sessionId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(items[0]?.id ?? null);
  // Typed replies by card id, kept across polls and card switches.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The last full card shown live: kept read-only when answered elsewhere under a typed reply.
  const lastShown = useRef<AeWaitingItem | null>(null);
  // A card kept on screen after the server refused its answer (a parked or archived chat), so
  // the refusal stays readable once the refetch drops the card.
  const [kept, setKept] = useState<string | null>(null);
  // The card opened from a row's Answer: its reply field takes the focus.
  const [focusId, setFocusId] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const live = items.find((c) => c.id === selected) ?? null;
  const stale = lastShown.current;
  const gone =
    !live &&
    selected !== null &&
    stale?.id === selected &&
    (Boolean(drafts[selected]?.trim()) || kept === selected);
  const full = live ?? (gone ? stale : (items[0] ?? null));
  const rest = items.filter((item) => item.id !== full?.id);
  const holding = Boolean(full && (gone || drafts[full.id]?.trim() || kept === full.id));
  useEffect(() => {
    if (live) lastShown.current = live;
    // Pin the card the section moved to, so the next poll keeps it.
    if (full && !gone && full.id !== selected) setSelected(full.id);
  }, [live, full, gone, selected]);
  // Hold the full card for the chat while a reply is typed for it or it is kept, before the
  // list can drop it: the pane and the dock's tray then stay open on it until Dismiss.
  useEffect(() => {
    aeSetCardHold(
      queryClient,
      sessionId,
      holding && full ? { item: full, kept: kept === full.id } : null,
    );
  }, [queryClient, sessionId, holding, full, kept]);
  // The hold goes with the section (a closed tray, another chat): a typed reply is lost with
  // it, and a refusal read is the end of that card.
  useEffect(
    () => () => aeSetCardHold(queryClient, sessionId, null),
    [queryClient, sessionId],
  );

  if (!full) return null;
  const count = items.length + (gone ? 1 : 0);
  const setDraft = (id: string, text: string) =>
    setDrafts((was) => {
      if (text) return { ...was, [id]: text };
      const { [id]: _dropped, ...others } = was;
      return others;
    });
  const dismiss = (id: string) => {
    setDraft(id, "");
    aeSetCardOutcome(queryClient, id, null);
    setKept(null);
    lastShown.current = null;
    setSelected(items[0]?.id ?? null);
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Waiting on you"
      className="mt-0.5 mb-2.5"
      data-testid="ae-questions"
    >
      <h3 className={cn(CAPTION, "mt-1.5 mb-0.5", AMBER_TEXT)}>Waiting on you · {count}</h3>
      <QuestionCard
        key={full.id}
        item={full}
        gone={gone}
        focus={focusId === full.id}
        reply={drafts[full.id] ?? ""}
        onReply={(text) => setDraft(full.id, text)}
        onKeep={() => setKept(full.id)}
        onDismiss={() => dismiss(full.id)}
        onJump={() => navigate(full.url)}
      />
      {rest.length > 0 && (
        <>
          <h3 className={cn(CAPTION, "mt-2.5")}>Also waiting</h3>
          <ul>
            {rest.map((item) => (
              <AlsoWaitingRow
                key={item.id}
                item={item}
                onAnswer={() => {
                  setSelected(item.id);
                  setKept(null);
                  setFocusId(item.id);
                  sectionRef.current?.scrollIntoView?.({ block: "nearest" });
                }}
                onJump={() => navigate(item.url)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The question in full: kind, time, words, pictures, choices, reply box and Jump. */
export function QuestionCard({
  item,
  gone = false,
  focus = false,
  reply,
  onReply,
  onKeep,
  onDismiss,
  onJump,
}: {
  item: AeWaitingItem;
  /** Answered elsewhere: shown read-only under the reply typed for it. */
  gone?: boolean;
  /** Focus the reply field on mount (the card was opened from a row's Answer). */
  focus?: boolean;
  reply: string;
  onReply: (text: string) => void;
  /** Keep this card on screen with its refusal after the list drops it. */
  onKeep: () => void;
  /** Drop a gone card and its typed reply. */
  onDismiss: () => void;
  onJump: () => void;
}) {
  const queryClient = useQueryClient();
  const outcome = useAeCardOutcome(item.id);
  // Written to the cache, not to this card, which may be gone when the answer settles.
  const onOutcome = (next: AeCardOutcome | null) => aeSetCardOutcome(queryClient, item.id, next);
  const replyRef = useRef<HTMLInputElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // Explain more with no words on file asks the chat: the server stamps it and hands back the line.
  const explain = useMutation({
    mutationKey: ["ae-card-explain", item.id],
    mutationFn: async () => {
      const line = await explainAeCard(item.id);
      if (item.session_id) aeDeliver(item.session_id, line);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY }),
    onError: (error) =>
      showToast(error instanceof Error ? error.message : "Could not ask the chat; try again."),
  });
  // Set on the tap itself: a second tap before the next render must not start a second post.
  const sending = useRef(false);
  useEffect(() => {
    if (focus) replyRef.current?.focus();
  }, [focus]);
  // Skipped posts resolve as "skipped" so they neither clear the reply nor show an error. The
  // callbacks write to the section and the cache, which outlive this card.
  const answer = useMutation({
    mutationKey: ["ae-card-answer", item.id],
    mutationFn: async (text: string) => {
      // The answer route hands back the chat's line, sent through the chat's own queue.
      const post = answerAeCardOnce(item.id, text, () => aeAnswerItem(item, text));
      if (!post) return "skipped" as const;
      await post;
      return "posted" as const;
    },
    onSuccess: (result) => {
      if (result !== "posted") return;
      onReply("");
      onOutcome({ sent: true });
      void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    },
    onError: (error) => {
      const refused =
        error instanceof AeCardAnswerError && (error.status === 409 || error.status === 404);
      onOutcome({
        note:
          error instanceof AeCardAnswerError
            ? error.message
            : "Could not post the answer; try again.",
        answered: error instanceof AeCardAnswerError && error.answered,
      });
      // Keep the card only for a refusal that stands (a parked or archived chat, a removed
      // card); a server or network error may be retried and must not pin it.
      if (refused && !error.answered) onKeep();
      if (refused) void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  // An answer to this card still out from an earlier mount keeps this one busy too.
  const elsewhere = useIsMutating({ mutationKey: ["ae-card-answer", item.id] }) > 0;
  const done = Boolean(outcome?.sent || outcome?.answered);
  const send = (text: string) => {
    const clean = text.trim();
    if (!clean || gone || done || sending.current || aeCardAnswerPending(item.id)) return;
    sending.current = true;
    onOutcome(null);
    answer.mutate(clean);
  };
  const busy = gone || done || elsewhere || answer.isPending;
  const note = outcome?.note ?? null;
  const when = aeWaitingWhen(item.asked_at);
  const words = aeQuestionParts(item.text);
  const choices = choicesOf(item);
  const choiceKeys = repeatKeys(choices);
  const details = choices.map((_, index) => item.choice_details?.[index]?.trim() ?? "");
  const tiles = details.some(Boolean);
  // A run card's `more` is its desktop prompt (Copy prompt), never the More block.
  const hasMore = Boolean(item.more?.trim()) && item.kind !== "run";
  const explained = Boolean(item.explain_asked || explain.isSuccess);
  const askChat = () => {
    if (!explain.isPending && !explained) explain.mutate();
  };
  const explainControl = gone || done ? null : hasMore ? (
    <button
      type="button"
      className={EXPLAIN}
      aria-expanded={moreOpen}
      onClick={() => setMoreOpen((was) => !was)}
      data-testid="ae-q-explain"
    >
      <ExplainMark />
      {moreOpen ? "Show less" : "Explain more"}
    </button>
  ) : explained ? (
    <span
      role="status"
      className={cn("inline-flex items-center gap-1.5 px-1.5 text-[12.5px]", AMBER_TEXT)}
      data-testid="ae-q-explain-status"
    >
      <span aria-hidden="true" className="inline-block size-[7px] rounded-full bg-current" />
      Asked the chat to explain
    </span>
  ) : (
    <button
      type="button"
      className={EXPLAIN}
      disabled={explain.isPending}
      onClick={askChat}
      data-testid="ae-q-explain"
    >
      <ExplainMark />
      Explain more
    </button>
  );
  return (
    <article
      className="@container/card mt-1.5 rounded-xl border border-amber-500/60 bg-amber-500/[0.07] px-3 py-2.5 dark:border-[#e8a23a]/60 dark:bg-[#e8a23a]/[0.07]"
      aria-label={`Question: ${item.text}`}
      data-testid="ae-q-card"
      data-item={item.id}
    >
      <div className="flex items-center gap-2">
        <KindTag kind={item.kind} />
        {when && (
          <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground">
            asked {when}
          </span>
        )}
      </div>
      <p
        className="mt-1.5 mb-0.5 text-sm leading-[1.35] font-semibold wrap-anywhere text-foreground dark:text-[#f1f1f3]"
        data-testid="ae-q-text"
      >
        {words.question}
      </p>
      {words.detail && (
        <p className="mb-2 text-[13px] wrap-anywhere text-muted-foreground dark:text-[#b3b8c1]">
          {words.detail}
        </p>
      )}
      {item.pictures.length > 0 && (
        <div className="mt-1 mb-2 flex flex-wrap gap-1.5">
          {pictureKeys(item.pictures).map(([key, picture]) => (
            <Picture key={key} picture={picture} />
          ))}
        </div>
      )}
      {moreOpen && item.more && (
        <MoreBlock text={item.more} asked={explained} onAsk={askChat} />
      )}
      {tiles ? (
        <>
          <div
            className={cn("mt-1.5 mb-2 grid grid-cols-1 gap-1.5", TILE_COLS[tileCols(choices.length)])}
            data-testid="ae-q-tiles"
          >
            {choices.map((choice, index) => (
              <button
                key={choiceKeys[index]}
                type="button"
                disabled={busy}
                className={cn(TILE, index === 0 && TILE_PRIMARY)}
                onClick={() => send(choice)}
                data-testid="ae-q-choice"
              >
                <b className="block text-[13px] font-semibold">{choice}</b>
                {details[index] && (
                  <span
                    className={cn(
                      "mt-px block text-xs leading-[1.3] font-normal",
                      index === 0 ? "text-white/90" : "text-muted-foreground dark:text-[#b3b8c1]",
                    )}
                    data-testid="ae-q-choice-detail"
                  >
                    {details[index]}
                  </span>
                )}
              </button>
            ))}
          </div>
          {explainControl && <div className="mb-2 flex flex-wrap gap-1.5">{explainControl}</div>}
        </>
      ) : (
        (choices.length > 0 || explainControl) && (
          <div className="mt-1.5 mb-2 flex flex-wrap items-center gap-1.5">
            {choices.map((choice, index) => (
              <button
                key={choiceKeys[index]}
                type="button"
                disabled={busy}
                className={cn(BTN, index === 0 && PRIMARY)}
                onClick={() => send(choice)}
                data-testid="ae-q-choice"
              >
                {choice}
              </button>
            ))}
            {explainControl}
          </div>
        )
      )}
      {item.kind === "vote" && <VoteExtras item={item} busy={busy} onSend={send} />}
      {item.kind === "run" && <RunExtras item={item} busy={busy} onSend={send} />}
      <div className="mt-1.5 flex items-center gap-2">
        <input
          ref={replyRef}
          type="text"
          value={reply}
          disabled={busy && !gone}
          readOnly={gone}
          maxLength={AE_CARD_ANSWER_MAX}
          enterKeyHint="send"
          aria-label={`Answer: ${item.text}`}
          placeholder={choices.length > 0 ? "Or say something else…" : "Type your answer…"}
          className="h-[30px] min-w-0 flex-1 rounded-lg border border-input bg-black/[0.04] px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-[#4a4d57] dark:bg-black/[0.18]"
          onChange={(event) => onReply(event.target.value)}
          onKeyDown={(event) => {
            // Enter would submit the composer's form around the dock.
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send(reply);
          }}
          data-testid="ae-q-reply"
        />
        {gone && (
          <button
            type="button"
            className={cn(BTN, "px-[9px] py-px text-[12.5px] whitespace-nowrap")}
            onClick={onDismiss}
            data-testid="ae-q-dismiss"
          >
            Dismiss
          </button>
        )}
        <button type="button" className={JUMP} onClick={onJump} data-testid="ae-q-jump">
          Jump ›
        </button>
      </div>
      {(gone || note || busy) && (
        <p
          role="status"
          className={cn("mt-1.5 text-xs", gone || note ? AMBER_TEXT : "text-muted-foreground")}
          data-testid="ae-q-note"
        >
          {note ?? (gone ? "Answered elsewhere" : outcome?.sent ? "Sent" : "Sending…")}
        </p>
      )}
    </article>
  );
}

/** One other open question: kind, words (two lines at most), time, Answer and Jump. */
export function AlsoWaitingRow({
  item,
  onAnswer,
  onJump,
}: {
  item: AeWaitingItem;
  /** Open this question as the full card in place. */
  onAnswer: () => void;
  onJump: () => void;
}) {
  const when = aeWaitingWhen(item.asked_at);
  const action = item.kind === "look" ? "Open" : "Answer";
  return (
    // Stacks on a narrow pane: the buttons go under the words, at the right.
    <li
      className="@container/q border-t border-border/60 py-[7px] first:border-t-0"
      data-testid="ae-q-row"
      data-item={item.id}
    >
      <div className="flex flex-col items-stretch gap-[5px] @min-[420px]/q:flex-row @min-[420px]/q:items-center @min-[420px]/q:gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2 text-[13.5px] text-foreground dark:text-[#f1f1f3]">
          <KindTag kind={item.kind} />
          <span className="line-clamp-2 wrap-anywhere" title={item.text}>
            {item.text}
          </span>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          {when && (
            <span className="text-xs whitespace-nowrap text-muted-foreground">since {when}</span>
          )}
          <button
            type="button"
            className={cn(BTN, "px-[9px] py-px text-[12.5px] whitespace-nowrap")}
            onClick={onAnswer}
            aria-label={`${action}: ${item.text}`}
            data-testid="ae-q-answer"
          >
            {action}
          </button>
          <button
            type="button"
            className={JUMP}
            onClick={onJump}
            aria-label={`Jump: ${item.text}`}
            data-testid="ae-q-row-jump"
          >
            Jump ›
          </button>
        </div>
      </div>
    </li>
  );
}

function ExplainMark() {
  return (
    <i
      aria-hidden="true"
      className="inline-flex size-[15px] items-center justify-center rounded-full border-[1.5px] border-current text-[10px] font-bold not-italic"
    >
      ?
    </i>
  );
}

/** The card's stored extra words, shown at once, with a way to ask the chat for more. */
function MoreBlock({ text, asked, onAsk }: { text: string; asked: boolean; onAsk: () => void }) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div
      className="mb-2 rounded-r-lg border-l-[3px] border-amber-500 bg-black/[0.04] px-2.5 py-[7px] text-[13px] text-foreground/90 dark:border-[#e8a23a] dark:bg-black/[0.16] dark:text-[#d6d8de]"
      data-testid="ae-q-more"
    >
      <h4 className={cn("mb-[3px] text-[11px] font-semibold tracking-[0.08em] uppercase", AMBER_TEXT)}>
        More from the chat
      </h4>
      {paragraphs.map((paragraph, index) => (
        // oxlint-disable-next-line no-array-index-key -- stored words, never reordered
        <p key={index} className="mb-1 whitespace-pre-line wrap-anywhere">
          {paragraph}
        </p>
      ))}
      <p className="mb-0">
        {asked ? (
          <span role="status" className={cn("text-[12.5px]", AMBER_TEXT)}>
            Asked the chat to explain
          </span>
        ) : (
          <button
            type="button"
            className="cursor-pointer text-[12.5px] text-link hover:underline focus-visible:underline focus-visible:outline-none"
            onClick={onAsk}
            data-testid="ae-q-ask-chat"
          >
            Still unclear? Ask the chat ›
          </button>
        )}
      </p>
    </div>
  );
}

const EXTRA_BTN = cn(BTN, "px-[9px] py-px text-[12.5px] whitespace-nowrap");

/** A vote card: open its page, then paste the line the page copied. */
function VoteExtras({
  item,
  busy,
  onSend,
}: {
  item: AeWaitingItem;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const navigate = useNavigate();
  const [box, setBox] = useState<Box>(null);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="ae-q-vote">
      {item.page && item.session_id && (
        <button
          type="button"
          className={EXTRA_BTN}
          onClick={() =>
            navigate(
              `/c/${encodeURIComponent(item.session_id!)}?file=${encodeURIComponent(item.page!)}`,
            )
          }
          data-testid="ae-q-open-page"
        >
          Open page
        </button>
      )}
      {box ? (
        <AePasteBox box="vote" busy={busy} onSend={onSend} onClose={() => setBox(null)} />
      ) : (
        <button
          type="button"
          className={EXTRA_BTN}
          disabled={busy}
          onClick={() => setBox("vote")}
          data-testid="ae-q-paste-vote"
        >
          Paste vote line
        </button>
      )}
    </div>
  );
}

/** A desktop run card: copy its prompt, then paste what the run gave back. */
function RunExtras({
  item,
  busy,
  onSend,
}: {
  item: AeWaitingItem;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const [box, setBox] = useState<Box>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="ae-q-run">
      {item.more && (
        <button
          type="button"
          className={EXTRA_BTN}
          onClick={() =>
            void copyText(item.more!).then(
              () => setCopied(true),
              () => showToast("Could not copy the prompt; open the chat and copy it there."),
            )
          }
          data-testid="ae-q-copy-prompt"
        >
          {copied ? "Copied" : "Copy prompt"}
        </button>
      )}
      {box ? (
        <AePasteBox box="results" busy={busy} onSend={onSend} onClose={() => setBox(null)} />
      ) : (
        <button
          type="button"
          className={EXTRA_BTN}
          disabled={busy}
          onClick={() => setBox("results")}
          data-testid="ae-q-paste-results"
        >
          Paste results
        </button>
      )}
    </div>
  );
}

/** A key per value that stays unique when the same value comes twice. */
function repeatKeys(values: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const n = seen.get(value) ?? 0;
    seen.set(value, n + 1);
    return `${n}:${value}`;
  });
}

/** A key per picture that stays unique when a card names the same file twice. */
function pictureKeys(pictures: readonly AeWaitingPicture[]): [string, AeWaitingPicture][] {
  const keys = repeatKeys(pictures.map((picture) => picture.path));
  return pictures.map((picture, index) => [keys[index], picture]);
}

/** A picture read through the chat's image cache; its entry is released on unmount. */
function Picture({ picture }: { picture: AeWaitingPicture }) {
  const [state, setState] = useState<ChatImageResult | null>(null);
  const { session_id: sessionId, path } = picture;
  // Keyed by chat and path, so a poll's fresh copy of the same picture reads nothing again.
  useEffect(() => {
    let cancelled = false;
    const use = aeAcquireWaitingPicture({ session_id: sessionId, path });
    void use.promise.then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
      use.release();
    };
  }, [sessionId, path]);
  const name = aeWaitingPictureName(picture.path);
  return (
    <figure
      className="m-0 max-w-full min-w-0 text-center text-[11px] text-muted-foreground"
      title={picture.path}
    >
      {state?.kind === "ready" ? (
        <img
          src={state.src}
          alt={name}
          className="block h-16 max-w-full rounded-md border border-border object-contain md:h-[84px]"
        />
      ) : (
        <span className="flex h-16 min-w-12 items-center justify-center rounded-md border border-border bg-muted/40 px-1.5 md:h-[84px]">
          {state === null ? "…" : "No preview"}
        </span>
      )}
      <figcaption className="wrap-anywhere">{name}</figcaption>
    </figure>
  );
}
