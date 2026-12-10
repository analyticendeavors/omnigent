// This chat's open questions, answered in place: the newest as a full card (kind, time, words,
// pictures, choices, a reply box, Jump), every other one as an "Also waiting" row whose Answer
// opens it as the full card. An answer posts into the chat; the waiting list then refetches.

import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ChatImageResult } from "@/lib/aeChatImageCache";
import {
  AE_CARD_ANSWER_MAX,
  AE_WAITING_QUERY_KEY,
  type AeWaitingItem,
  type AeWaitingPicture,
  AeCardAnswerError,
  aeAcquireWaitingPicture,
  aeCardAnswerPending,
  aeQuestionParts,
  aeWaitingKindLabel,
  aeWaitingPictureName,
  aeWaitingWhen,
  answerAeCardOnce,
} from "@/lib/aeWaitingCards";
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
/** The choice a `task` card offers when its asker gave none. */
const TASK_DONE = "Done";

const KIND_TONE: Record<string, string> = {
  decide: "border-amber-600 text-amber-700 dark:border-[#e8a23a] dark:text-[#e8a23a]",
  task: "border-amber-600 text-amber-700 dark:border-[#e8a23a] dark:text-[#e8a23a]",
  look: "border-blue-500 text-blue-600 dark:text-blue-400",
};

function KindTag({ kind }: { kind: string }) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-[4px] border px-[5px] text-[10.5px] leading-4 font-bold tracking-[0.06em]",
        KIND_TONE[kind] ?? "border-border text-muted-foreground",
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
 * The "Waiting on you" section: `items` are this chat's open questions, newest first
 * (`aeChatQuestions`). The card opened in full is pinned, so a poll never swaps it under the
 * reader; a card answered elsewhere stays, read-only, while a reply is typed for it.
 */
export function AeQuestionCards({ items }: { items: readonly AeWaitingItem[] }) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string | null>(items[0]?.id ?? null);
  // Typed replies by card id, kept while the section is mounted, across polls.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The last full card shown live: kept read-only when answered elsewhere under a typed reply.
  const lastShown = useRef<AeWaitingItem | null>(null);
  // A card kept on screen after the server refused its answer (a parked or archived chat), so
  // the refusal stays readable once the refetch drops the card.
  const [kept, setKept] = useState<string | null>(null);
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
  useEffect(() => {
    if (live) lastShown.current = live;
    // Pin the card the section moved to, so the next poll keeps it.
    if (full && !gone && full.id !== selected) setSelected(full.id);
  }, [live, full, gone, selected]);

  if (!full) return null;
  const count = items.length + (gone ? 1 : 0);
  const setDraft = (id: string, text: string) =>
    setDrafts((was) => {
      if (text) return { ...was, [id]: text };
      const { [id]: _dropped, ...others } = was;
      return others;
    });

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
        reply={drafts[full.id] ?? ""}
        onReply={(text) => setDraft(full.id, text)}
        onKeep={() => setKept(full.id)}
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
  reply,
  onReply,
  onKeep,
  onJump,
}: {
  item: AeWaitingItem;
  /** Answered elsewhere: shown read-only under the reply typed for it. */
  gone?: boolean;
  reply: string;
  onReply: (text: string) => void;
  /** Keep this card on screen with its refusal after the list drops it. */
  onKeep: () => void;
  onJump: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  // Set on the tap itself: a second tap before the next render must not start a second post.
  const sending = useRef(false);
  // Skipped posts resolve as "skipped" so they neither clear the reply nor show an error.
  const answer = useMutation({
    mutationKey: ["ae-card-answer", item.id],
    mutationFn: async (text: string) => {
      const post = answerAeCardOnce(item.id, text);
      if (!post) return "skipped" as const;
      await post;
      return "posted" as const;
    },
    onSuccess: (result) => {
      if (result !== "posted") return;
      onReply("");
      void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    },
    onError: (error) => {
      const refused =
        error instanceof AeCardAnswerError && (error.status === 409 || error.status === 404);
      setNote(
        error instanceof AeCardAnswerError
          ? error.message
          : "Could not post the answer; try again.",
      );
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
  const send = (text: string) => {
    const clean = text.trim();
    if (!clean || gone || sending.current || aeCardAnswerPending(item.id)) return;
    if (answer.data === "posted") return;
    sending.current = true;
    setNote(null);
    answer.mutate(clean);
  };
  const busy = gone || elsewhere || answer.isPending || answer.data === "posted";
  const when = aeWaitingWhen(item.asked_at);
  const words = aeQuestionParts(item.text);
  const choices = choicesOf(item);
  return (
    <article
      className="mt-1.5 rounded-xl border border-amber-500/60 bg-amber-500/[0.07] px-3 py-2.5 dark:border-[#e8a23a]/60 dark:bg-[#e8a23a]/[0.07]"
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
      {choices.length > 0 && (
        <div className="mt-1.5 mb-2 flex flex-wrap gap-1.5">
          {choices.map((choice, index) => (
            <button
              key={choice}
              type="button"
              disabled={busy}
              className={cn(BTN, index === 0 && PRIMARY)}
              onClick={() => send(choice)}
              data-testid="ae-q-choice"
            >
              {choice}
            </button>
          ))}
        </div>
      )}
      <div className="mt-1.5 flex items-center gap-2">
        <input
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
          {note ?? (gone ? "Answered elsewhere" : answer.data === "posted" ? "Sent" : "Sending…")}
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
            data-testid="ae-q-answer"
          >
            {item.kind === "look" ? "Open" : "Answer"}
          </button>
          <button type="button" className={JUMP} onClick={onJump} data-testid="ae-q-row-jump">
            Jump ›
          </button>
        </div>
      </div>
    </li>
  );
}

/** A key per picture that stays unique when a card names the same file twice. */
function pictureKeys(pictures: readonly AeWaitingPicture[]): [string, AeWaitingPicture][] {
  const seen = new Map<string, number>();
  return pictures.map((picture) => {
    const n = seen.get(picture.path) ?? 0;
    seen.set(picture.path, n + 1);
    return [`${n}:${picture.path}`, picture];
  });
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
    <figure className="m-0 text-center text-[11px] text-muted-foreground" title={picture.path}>
      {state?.kind === "ready" ? (
        <img
          src={state.src}
          alt={name}
          className="block h-16 rounded-md border border-border md:h-[84px]"
        />
      ) : (
        <span className="flex h-16 min-w-12 items-center justify-center rounded-md border border-border bg-muted/40 px-1.5 md:h-[84px]">
          {state === null ? "…" : "No preview"}
        </span>
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
}
