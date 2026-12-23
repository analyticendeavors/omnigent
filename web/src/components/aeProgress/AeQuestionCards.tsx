// This chat's open questions and its steps on the user, one list answered in place: the newest
// question as a full card (kind, time, words, choice tiles with their pictures, one reply box,
// Explain more, Jump), every other item as an "Also waiting" row whose Answer opens it as the
// full card. An answer is queued in the chat as its line; the server records it
// when the line sends, and the waiting list then refetches. An answered question is one line,
// counted nowhere, until the list drops it (AeReadingAnswer).

import { useQueryClient } from "@tanstack/react-query";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { type RefObject, useEffect, useRef, useState } from "react";
import {
  AE_CARD_ANSWER_MAX,
  type AeWaitingItem,
  aeIsStepId,
  aeQuestionParts,
  aeSetCardHold,
  aeWaitingKindLabel,
  aeWaitingPictureName,
  aeWaitingWhen,
  useAeReplacedBy,
} from "@/lib/aeWaitingCards";
import { showToast } from "@/components/ui/toast";
import {
  AeCopyPrompt,
  AePromptBlock,
  AeWaitingInbox,
} from "@/components/aeProgress/AeWaitingInbox";
import {
  AePictureButton,
  AePictureStrip,
  AePictureViewer,
} from "@/components/aeProgress/AeChoicePictures";
import {
  aeChoicePictures,
  aeRecommendedIndex,
  aeStripPictures,
  aeTileColumns,
} from "@/lib/aeChoiceLook";
import { useAePinRoom } from "@/lib/aePinRoom";
import {
  AE_BADGE_ON_FILL,
  AE_BTN,
  AE_BTN_MAIN,
  AE_BTN_OTHER,
  AE_EXPLAIN,
  AE_EXPLAIN_Q,
  AE_NEUTRAL_CARD,
  AE_TILE,
  AE_TILE_MAIN,
} from "@/lib/aeButtonLook";
import { aeActionInFlight, useAeActionsInFlight } from "@/lib/aeQueuedActions";
import {
  type AeQueuedLike,
  aeOrdinal,
  aeQueuedExplain,
  aeQueuedPosition,
  aeQueuedRetry,
} from "@/lib/aeWaitingActions";
import { AE_READING_ANSWER, aeReadingNote } from "@/lib/aeReadingAnswer";
import { AeReadingAnswer } from "@/components/aeProgress/AeReadingAnswer";
import { aeAnswerItem, aeExplainItem, aeRestoreCard } from "@/lib/aeWaitingInbox";
import { AE_KIND_TONE, AE_KIND_TONE_AMBER } from "@/lib/aeWaitingKindTone";
import { useChatStore } from "@/store/chatStore";
import { AeLinkedText } from "@/components/aeProgress/AeLinkedText";
import { AeMultiChoice } from "@/components/aeProgress/AeMultiChoice";
import { useNavigate } from "@/lib/routing";
import { useAeOpenPage } from "@/components/aeProgress/useAeOpenPage";
import { cn } from "@/lib/utils";
import { AeAwaitingMarker } from "@/components/AeAwaitingMarker";
import { AePausedBand } from "@/components/aeProgress/AePausedBand";
import { AeLookApprove } from "@/components/aeProgress/AeLookApprove";
import { aeLookBinding } from "@/lib/aeLookApprove";
import { aeLookHeads } from "@/lib/aeLookHead";
import { aeKeptEnded } from "@/lib/aeMergeForMe";
import type { AeDockQuestion } from "@/lib/aeActionDock";
import { AE_AWAITING_TITLE } from "@/lib/aeAwaiting";
import { useComposerAttachments } from "@/hooks/useComposerAttachments";
import { ComposerAttachments } from "@/components/ComposerAttachments";
import { ComposerFeedbackRow } from "@/components/composer/ChatComposer";

const AMBER_TEXT = "text-amber-700 dark:text-[#e8a23a]";
const CAPTION = "text-[11px] font-normal tracking-[0.08em] text-muted-foreground uppercase";
// A phone gives Jump a 44 px square to tap, the words centred in it.
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";
// Buttons (2A): the main action filled, the rest outlined; a choice wraps inside the card.
const BTN = cn(AE_BTN, AE_BTN_OTHER);
const PRIMARY = AE_BTN_MAIN;
const TILE = AE_TILE;
// A tile that holds a picture button and a choice button: the box alone, no hover of its own.
const TILE_BOX =
  "rounded-lg border border-foreground/60 bg-background px-[11px] py-1.5 text-left text-foreground dark:border-[#9097a3] dark:bg-[#1b1e24] dark:text-[#f1f1f3]";
const TILE_BOX_MAIN =
  "border-primary bg-primary text-primary-foreground dark:border-primary dark:bg-primary dark:text-primary-foreground [&_.ae-detail]:text-primary-foreground/80";
const BADGE = AE_BADGE_ON_FILL;
// Phone-wide tap targets: 44 px tall below the md breakpoint.
const T44 = "max-md:min-h-11";
const INPUT =
  "h-[30px] min-w-0 flex-1 rounded-lg border border-input bg-black/[0.04] px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-[#4a4d57] dark:bg-black/[0.18]";
const PASTE =
  "w-full resize-y rounded-lg border border-input bg-black/[0.04] px-2.5 py-1.5 font-mono text-[12.5px] leading-snug text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-[#4a4d57] dark:bg-black/[0.18]";
// On a phone the answer row sticks to the pane's bottom edge while its card is in view, as an
// opaque band in the card's own colour: --muted is translucent in both themes, so it sits over
// the page colour as an inset layer, with the card's amber tint over that. Tiles scrolling under
// the band stay hidden behind it.
const PINNED_ROW =
  "max-md:sticky max-md:bottom-0 max-md:z-[1] max-md:-mx-3 max-md:-mb-2.5 max-md:px-3 max-md:pb-2.5 max-md:rounded-b-xl max-md:bg-background";
const PINNED =
  "max-md:shadow-[inset_0_0_0_999px_rgb(232_162_58/0.07),inset_0_0_0_999px_color-mix(in_oklch,var(--muted)_85%,transparent)] dark:max-md:shadow-[inset_0_0_0_999px_rgb(232_162_58/0.07),inset_0_0_0_999px_color-mix(in_oklch,var(--muted)_70%,transparent)]";
// The same band in a neutral card's colour.
const PINNED_NEUTRAL =
  "max-md:shadow-[inset_0_0_0_999px_color-mix(in_oklch,var(--foreground)_3%,transparent),inset_0_0_0_999px_color-mix(in_oklch,var(--muted)_85%,transparent)] dark:max-md:shadow-[inset_0_0_0_999px_color-mix(in_oklch,var(--foreground)_3%,transparent),inset_0_0_0_999px_color-mix(in_oklch,var(--muted)_70%,transparent)]";
const EXPLAIN = AE_EXPLAIN;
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

/** The words an answered card shrinks to; a look card bound to a merge keeps its merge facts. */
function readingNote(item: AeWaitingItem, queued: readonly AeQueuedLike[]): string | null {
  if (item.kind === "look" && aeLookBinding(item.merge_pr)) return null;
  return aeReadingNote(item, queued);
}

/** A card's choices: its own, or Done for a task that offers none. */
function choicesOf(item: AeWaitingItem): string[] {
  return item.choices.length === 0 && item.kind === "task" ? [TASK_DONE] : item.choices;
}

/**
 * The "Waiting on you" section: `items` are one chat's open questions and its family chats',
 * newest first (`aeChatQuestions`); a family chat's carries that chat's name. The open card and
 * typed replies belong to `sessionId`'s chat and start over when the chat changes; an answer's
 * state comes from the chat's queue and the server, so it outlives the pane and a chat switch. A
 * card answered elsewhere under a typed reply is held for the chat (`useAeCardHold`) while the
 * section is open, so the pane stays open on it after the list drops it.
 */
export function AeQuestionCards({
  items,
  steps = NO_STEPS,
  sessionId,
  nowMs = Date.now(),
  popups = NO_POPUPS,
}: {
  items: readonly AeWaitingItem[];
  /**
   * This chat's steps on the user, listed under its questions as the inbox's own mini cards, so
   * they keep every action the inbox gives them (clear with a reason and Undo, Already done,
   * Paste results).
   */
  steps?: readonly AeWaitingItem[];
  sessionId: string;
  /** The clock for the steps' "since" times. */
  nowMs?: number;
  /** This chat's pop-ups: they pause it, so they head the list in a pink band (vote 3A). */
  popups?: readonly AeDockQuestion[];
}) {
  return (
    <Section
      key={sessionId}
      items={items}
      steps={steps}
      sessionId={sessionId}
      nowMs={nowMs}
      popups={popups}
    />
  );
}

/**
 * Replies begun on look cards, by card id. Such a card moves between its full form here and its
 * quiet line (AeGettingReadyRow) as its pull request turns ready or not; both write a reply here,
 * and only here, so a move never loses it or brings back older words.
 */
export const aeLookReplies = new Map<string, { text: string; files: File[] }>();

export function aeKeepLookReply(id: string, change: Partial<{ text: string; files: File[] }>) {
  const next = { ...(aeLookReplies.get(id) ?? { text: "", files: [] }), ...change };
  if (next.text || next.files.length > 0) aeLookReplies.set(id, next);
  else aeLookReplies.delete(id);
}

const NO_STEPS: readonly AeWaitingItem[] = [];
const NO_POPUPS: readonly AeDockQuestion[] = [];

/**
 * The card opened in full is pinned, so a poll never swaps it under the reader; a card answered
 * elsewhere stays, read-only, while a reply is typed for it, until Dismiss.
 */
function Section({
  items,
  steps: allSteps,
  sessionId,
  nowMs,
  popups,
}: {
  items: readonly AeWaitingItem[];
  steps: readonly AeWaitingItem[];
  sessionId: string;
  nowMs: number;
  popups: readonly AeDockQuestion[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const queued = useChatStore((st) => st.queuedMessages);
  useAeActionsInFlight();
  // Answered questions leave the cards and the count at once, each for its one line.
  const all = items.filter((item) => readingNote(item, queued) === null);
  const [selected, setSelected] = useState<string | null>(all[0]?.id ?? null);
  // Typed replies by card id, kept across polls and card switches.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Files pasted into a card's reply by card id, kept across card switches like the drafts.
  const [attached, setAttached] = useState<Record<string, File[]>>({});
  const [, setLookEdits] = useState(0);
  // The last full card shown live: kept read-only when answered elsewhere under a typed reply.
  const lastShown = useRef<AeWaitingItem | null>(null);
  // The card opened from a row's Answer: its reply field takes the focus.
  const [focusId, setFocusId] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Questions, newest first; the steps follow as mini cards and are acted on in place.
  const steps = allSteps.filter((step) => !items.some((item) => item.id === step.id));
  const live = all.find((c) => c.id === selected) ?? null;
  const stale = lastShown.current;
  const replyOf = (id: string) => aeLookReplies.get(id)?.text ?? drafts[id] ?? "";
  const filesOf = (id: string) => aeLookReplies.get(id)?.files ?? attached[id];
  const replyHeld = (id: string) => Boolean(replyOf(id).trim() || filesOf(id)?.length);
  const gone = !live && selected !== null && stale?.id === selected && replyHeld(selected);
  const full = live ?? (gone ? stale : (all[0] ?? null));
  const rest = all.filter((item) => item.id !== full?.id);
  const reading = items.flatMap((item) => {
    const note = item.id === full?.id ? null : readingNote(item, queued);
    return note ? [{ item, note }] : [];
  });
  const readingLines = reading.map(({ item, note }) => (
    <AeReadingAnswer key={item.id} item={item} note={note} onJump={() => navigate(item.url)} />
  ));
  // A card that is no longer ready is here only by its hold, which emptying its reply to rewrite
  // it must not end.
  const holding = Boolean(full && (gone || replyHeld(full.id) || full.getting_ready));
  useEffect(() => {
    if (live) lastShown.current = live;
    // Pin the card the section moved to, so the next poll keeps it.
    if (full && !gone && full.id !== selected) setSelected(full.id);
  }, [live, full, gone, selected]);
  // Hold the full card for the chat while a reply is typed for it, before the list can drop
  // it: the pane and the dock's tray then stay open on it until Dismiss.
  useEffect(() => {
    aeSetCardHold(queryClient, sessionId, holding && full ? { item: full } : null);
  }, [queryClient, sessionId, holding, full]);
  // The hold goes with the section (a closed tray, another chat): a typed reply is lost with it.
  useEffect(() => () => aeSetCardHold(queryClient, sessionId, null), [queryClient, sessionId]);

  // A pop-up pauses the chat with or without cards: the band shows on its own (review round 1).
  if (!full) {
    if (popups.length === 0 && reading.length === 0) return null;
    return (
      <section aria-label="Waiting on you" className="mt-0.5 mb-2.5" data-testid="ae-questions">
        <AePausedBand popups={popups} />
        {readingLines}
        {steps.length > 0 && (
          <>
            <h3 className={cn(CAPTION, "mt-2 mb-0.5", AMBER_TEXT)}>
              {popups.length > 0 ? AE_AWAITING_TITLE.waiting : "Waiting on you"} · {steps.length}
            </h3>
            <AeWaitingInbox items={steps} sessionId={sessionId} nowMs={nowMs} embedded />
          </>
        )}
      </section>
    );
  }
  const count = all.length + steps.length + (gone ? 1 : 0);
  // A look card's reply lives in aeLookReplies; the redraw comes from its count here.
  const isLook = (id: string) => full?.id === id && full.kind === "look";
  const setDraft = (id: string, text: string) => {
    if (isLook(id)) {
      aeKeepLookReply(id, { text });
      setLookEdits((was) => was + 1);
      return;
    }
    setDrafts((was) => {
      if (text) return { ...was, [id]: text };
      const { [id]: _dropped, ...others } = was;
      return others;
    });
  };
  const setFiles = (id: string, files: File[]) => {
    if (isLook(id)) {
      if (filesOf(id) === files || (!filesOf(id)?.length && files.length === 0)) return;
      aeKeepLookReply(id, { files });
      setLookEdits((was) => was + 1);
      return;
    }
    setAttached((was) => {
      if (files.length > 0) return was[id] === files ? was : { ...was, [id]: files };
      if (!(id in was)) return was;
      const { [id]: _dropped, ...others } = was;
      return others;
    });
  };
  const dismiss = (id: string) => {
    setDraft(id, "");
    setFiles(id, []);
    lastShown.current = null;
    setSelected(all[0]?.id ?? null);
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Waiting on you"
      className="mt-0.5 mb-2.5"
      data-testid="ae-questions"
    >
      <AePausedBand popups={popups} />
      {readingLines}
      {popups.length > 0 ? (
        // Beside a pop-up, the cards say the chat keeps working past them (vote 3A).
        <h3 className={cn(CAPTION, "mt-2 mb-0.5 flex items-center gap-1.5", AMBER_TEXT)}>
          <AeAwaitingMarker level="waiting" className="scale-80" />
          {AE_AWAITING_TITLE.waiting} · {count}
        </h3>
      ) : (
        <h3 className={cn(CAPTION, "mt-1.5 mb-0.5", AMBER_TEXT)}>Waiting on you · {count}</h3>
      )}
      <QuestionCard
        key={full.id}
        item={full}
        gone={gone}
        focus={focusId === full.id}
        reply={replyOf(full.id)}
        onReply={(text) => setDraft(full.id, text)}
        attached={filesOf(full.id)}
        onAttached={(files) => setFiles(full.id, files)}
        onDismiss={() => dismiss(full.id)}
        onJump={() => navigate(full.url)}
        from={childName(full, sessionId)}
      />
      {rest.length + steps.length > 0 && (
        <h3 className={cn(CAPTION, "mt-2.5")}>Also waiting · {rest.length + steps.length}</h3>
      )}
      {rest.length > 0 && (
        <ul>
          {rest.map((item) => (
            <AlsoWaitingRow
              key={item.id}
              item={item}
              onAnswer={() => {
                setSelected(item.id);
                setFocusId(item.id);
                sectionRef.current?.scrollIntoView?.({ block: "nearest" });
              }}
              onJump={() => navigate(item.url)}
              from={childName(item, sessionId)}
            />
          ))}
        </ul>
      )}
      {steps.length > 0 && (
        <AeWaitingInbox items={steps} sessionId={sessionId} nowMs={nowMs} embedded />
      )}
    </section>
  );
}

/** The family chat a question came from; null for `sessionId`'s own. */
function childName(item: AeWaitingItem, sessionId: string): string | null {
  if (!item.session_id || item.session_id === sessionId) return null;
  return item.session_title?.trim() || "A child chat";
}

/** The question in full: kind, time, words, pictures, choices, reply box and Jump. */
export function QuestionCard({
  item,
  gone = false,
  focus = false,
  reply,
  onReply,
  attached,
  onAttached,
  onDismiss,
  onAnswered,
  onJump,
  from = null,
  neutral = false,
}: {
  item: AeWaitingItem;
  /** The family chat that asked, by name; null for this chat's own. */
  from?: string | null;
  /** A handoff chat's question: grey, since it is not one of this chat's own waits. */
  neutral?: boolean;
  /** Answered elsewhere: shown read-only under the reply typed for it. */
  gone?: boolean;
  /** Focus the reply field on mount (the card was opened from a row's Answer). */
  focus?: boolean;
  reply: string;
  onReply: (text: string) => void;
  /** Files pasted into the reply, sent with the answer; the card starts from these. */
  attached?: File[];
  /** Every change to the pasted files, so the owner keeps them across card switches. */
  onAttached?: (files: File[]) => void;
  /** Drop a gone card and its typed reply. */
  onDismiss: () => void;
  /** An answer went out from this card. */
  onAnswered?: () => void;
  onJump: () => void;
}) {
  const accent = neutral ? "text-muted-foreground" : AMBER_TEXT;
  const queued = useChatStore((st) => st.queuedMessages);
  useAeActionsInFlight();
  // The server could not send this act with the chat's queue: the item is open again.
  const failed = Boolean(item.queue_error);
  const openPage = useAeOpenPage();
  const replyRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const answerRow = useRef<HTMLDivElement>(null);
  const pinFits = useAePinRoom(answerRow);
  const [moreOpen, setMoreOpen] = useState(false);
  const lookBinding = item.kind === "look" ? aeLookBinding(item.merge_pr) : null;
  // The full-size viewer: a choice's picture (with Pick) or one of the plain pictures.
  const [viewer, setViewer] = useState<{ index: number; pick: boolean } | null>(null);
  // Ctrl+V of files into the reply attaches them, as the chat composer does.
  const attachments = useComposerAttachments({ initialFiles: attached, keepText: true });
  const onAttachedRef = useRef(onAttached);
  onAttachedRef.current = onAttached;
  useEffect(() => {
    onAttachedRef.current?.(attachments.files);
  }, [attachments.files]);
  useEffect(() => {
    if (focus) replyRef.current?.focus();
  }, [focus]);
  // Answered while a line carrying its marker waits in the chat's queue, while that line is
  // sending, or once the server reports the chat has it; deleting the queued line undoes it.
  const queuedAt = aeQueuedPosition(item, queued);
  // The answer's send failed and its line waits for Retry: not answered, yet not open either.
  const retry = !queuedAt && aeQueuedRetry(item, queued);
  const sending = aeActionInFlight(item.id);
  const done = Boolean(queuedAt || retry || item.answered_pending || sending?.kind === "answer");
  // Set on the tap itself, so a second tap before the queue re-renders the card queues nothing;
  // cleared once the card is answerable again (its queued line deleted).
  const queuedRef = useRef(false);
  useEffect(() => {
    if (!done) queuedRef.current = false;
  }, [done]);
  const send = (text: string) => {
    const clean = text.trim();
    const files = attachments.files;
    if ((!clean && files.length === 0) || gone || done || queuedRef.current) return;
    try {
      aeAnswerItem(item, clean, undefined, files);
      queuedRef.current = true;
      onAnswered?.();
      onReply("");
      // Cleared only once queued: a throw above keeps the files for another try.
      attachments.clear();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not queue the answer; try again.");
    }
  };
  const note = gone ? null : readingNote(item, queued);
  if (note) return <AeReadingAnswer item={item} note={note} onJump={onJump} />;
  const busy = gone || done;
  const when = aeWaitingWhen(item.asked_at);
  const words = aeQuestionParts(item.text);
  const choices = choicesOf(item);
  const choiceKeys = repeatKeys(choices);
  const details = choices.map((_, index) => item.choice_details?.[index]?.trim() ?? "");
  const choicePictures = aeChoicePictures(item, choices);
  const stripPictures = aeStripPictures(item, choicePictures);
  const recommended = aeRecommendedIndex(item, choices);
  const tiles = Boolean(choicePictures) || details.some(Boolean);
  const multi = item.multi_select === true && choices.length >= 2 && !choicePictures;
  // A step reported from the list is not a card: the chat cannot be asked to explain it.
  const isStep = aeIsStepId(item.id);
  const prompt = item.kind === "run" ? item.more?.trim() : undefined;
  // A run card's `more` is its desktop prompt (shown above Copy prompt), never the More block.
  const hasMore = Boolean(item.more?.trim()) && item.kind !== "run";
  const explained = Boolean(
    item.explain_asked || aeQueuedExplain(item, queued) || sending?.kind === "explain",
  );
  const askChat = () => {
    if (explained) return;
    try {
      aeExplainItem(item);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not ask the chat; try again.");
    }
  };
  // Phone (3B): a small "?" beside the kind tag; desktop keeps the words.
  const explainQ =
    gone || done || isStep ? null : explained && !hasMore ? (
      <span
        role="status"
        className={cn("inline-flex items-center gap-1 text-[12px] md:hidden", accent)}
        data-testid="ae-q-explain-status-q"
      >
        <span aria-hidden="true" className="inline-block size-[7px] rounded-full bg-current" />
        Asked
      </span>
    ) : (
      <button
        type="button"
        aria-label={hasMore && moreOpen ? "Show less" : "Explain more"}
        title={hasMore && moreOpen ? "Show less" : "Explain more"}
        aria-expanded={hasMore ? moreOpen : undefined}
        className={cn(AE_EXPLAIN_Q, "md:hidden")}
        onClick={hasMore ? () => setMoreOpen((was) => !was) : askChat}
        data-testid="ae-q-explain-q"
      >
        ?
      </button>
    );
  const explainControl =
    gone || done || isStep ? null : hasMore ? (
      <button
        type="button"
        className={cn(EXPLAIN, "max-md:hidden")}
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
        className={cn(
          "inline-flex items-center gap-1.5 px-1.5 text-[12.5px] max-md:hidden",
          accent,
        )}
        data-testid="ae-q-explain-status"
      >
        <span aria-hidden="true" className="inline-block size-[7px] rounded-full bg-current" />
        Asked the chat to explain
      </span>
    ) : (
      <button
        type="button"
        className={cn(EXPLAIN, "max-md:hidden")}
        onClick={askChat}
        data-testid="ae-q-explain"
      >
        <ExplainMark />
        Explain more
      </button>
    );
  // The words sit at the end of a plain choice row; with tiles or no choices, by the reply box.
  const inChoiceRow = !multi && !tiles && choices.length > 0 && !prompt;
  const badge = (index: number) =>
    index === recommended ? (
      <span className={BADGE} data-testid="ae-q-recommended">
        Recommended
      </span>
    ) : null;
  const detailLine = (index: number) =>
    details[index] ? (
      <span
        className={cn(
          "ae-detail mt-px block text-xs leading-[1.3] font-normal",
          index !== recommended && "text-muted-foreground dark:text-[#b3b8c1]",
        )}
        data-testid="ae-q-choice-detail"
      >
        {details[index]}
      </span>
    ) : null;
  const placeholder =
    item.kind === "vote"
      ? choices.length > 0
        ? "Or paste the vote line…"
        : "Paste the vote line, or type an answer…"
      : choices.length > 0
        ? "Or say something else…"
        : "Type your answer…";
  const replyProps = {
    value: reply,
    disabled: busy && !gone,
    readOnly: gone,
    "aria-label": `Answer: ${item.text}`,
    onChange: (event: { target: { value: string } }) => onReply(event.target.value),
    onPaste: busy ? undefined : attachments.onPaste,
    "data-testid": "ae-q-reply",
  };
  const tail = (
    <>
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
      <button type="button" className={cn(JUMP, T44)} onClick={onJump} data-testid="ae-q-jump">
        Jump ›
      </button>
    </>
  );
  return (
    <article
      className={cn(
        "@container/card mt-1.5 rounded-xl border px-3 py-2.5",
        neutral
          ? AE_NEUTRAL_CARD
          : "border-amber-500/60 bg-amber-500/[0.07] dark:border-[#e8a23a]/60 dark:bg-[#e8a23a]/[0.07]",
      )}
      aria-label={`Question: ${item.text}`}
      data-testid="ae-q-card"
      data-item={item.id}
    >
      <div className="flex items-center gap-2">
        <KindTag kind={item.kind} />
        {explainQ}
        {from && (
          <span
            className="min-w-0 truncate text-xs text-muted-foreground"
            title={from}
            data-testid="ae-q-from"
          >
            {from}
          </span>
        )}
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
        <AeLinkedText text={words.question} />
      </p>
      {!gone && !done && <ReplacedLine item={item} />}
      {failed && !done && (
        <p
          role="alert"
          className="mt-1 text-[12.5px] text-red-600 dark:text-red-400"
          data-testid="ae-q-not-sent"
        >
          Your answer did not send; answer again.
        </p>
      )}
      {words.detail && (
        <p className="mb-2 text-[13px] wrap-anywhere text-muted-foreground dark:text-[#b3b8c1]">
          <AeLinkedText text={words.detail} />
        </p>
      )}
      {stripPictures.length > 0 && (
        <AePictureStrip
          pictures={stripPictures}
          onOpen={(index) => setViewer({ index, pick: false })}
        />
      )}
      {moreOpen && item.more && (
        <MoreBlock text={item.more} asked={explained} neutral={neutral} onAsk={askChat} />
      )}
      {item.kind === "vote" && item.page && item.session_id && (
        <div className="mt-1.5 mb-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className={cn(AE_BTN, PRIMARY)}
            onClick={() => openPage(item.session_id!, item.page!)}
            data-testid="ae-q-open-page"
          >
            Open page
          </button>
        </div>
      )}
      {item.kind === "look" && lookBinding && !gone && (
        <AeLookApprove
          cardId={item.id}
          binding={lookBinding}
          sessionId={item.session_id}
          pictures={stripPictures.length > 0 || choicePictures !== null}
          answered={done}
          ownPress={item.own_press ?? null}
          stalled={item.merge_stalled === true}
          keptEnded={aeKeptEnded(item.kept_ended)}
          onAnswered={onAnswered}
          {...aeLookHeads(item)}
        />
      )}
      {prompt && (
        <div className="mt-1.5 mb-2 flex flex-wrap items-center gap-1.5" data-testid="ae-q-run">
          <AePromptBlock prompt={prompt} testId="ae-q-prompt" />
          <AeCopyPrompt prompt={prompt} className={cn(AE_BTN, PRIMARY)} testId="ae-q-copy-prompt" />
        </div>
      )}
      {multi ? (
        <AeMultiChoice
          choices={choices}
          details={details}
          recommended={recommended}
          busy={busy}
          onSend={send}
        />
      ) : tiles ? (
        <div
          className={cn(
            "mt-1.5 mb-2 grid grid-cols-1 gap-2",
            aeTileColumns(choices.length, Boolean(choicePictures)),
          )}
          data-testid="ae-q-tiles"
        >
          {choices.map((choice, index) =>
            choicePictures ? (
              <div
                key={choiceKeys[index]}
                className={cn(
                  TILE_BOX,
                  "flex flex-col gap-1.5",
                  index === recommended && TILE_BOX_MAIN,
                )}
                data-testid="ae-q-tile"
              >
                <AePictureButton
                  picture={choicePictures[index]}
                  height={150}
                  label={choice}
                  onOpen={() => setViewer({ index, pick: true })}
                />
                <button
                  type="button"
                  disabled={busy}
                  className="-mx-[11px] -mb-1.5 cursor-pointer rounded-b-lg px-[11px] pb-1.5 text-left wrap-anywhere focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 max-md:min-h-11"
                  onClick={() => send(choice)}
                  data-testid="ae-q-choice"
                >
                  <b className="block text-[13px] font-semibold">
                    {choice}
                    {badge(index)}
                  </b>
                  {detailLine(index)}
                </button>
              </div>
            ) : (
              <button
                key={choiceKeys[index]}
                type="button"
                disabled={busy}
                className={cn(TILE, index === recommended && AE_TILE_MAIN, "max-md:min-h-11")}
                onClick={() => send(choice)}
                data-testid="ae-q-choice"
              >
                <b className="block text-[13px] font-semibold">
                  {choice}
                  {badge(index)}
                </b>
                {detailLine(index)}
              </button>
            ),
          )}
        </div>
      ) : (
        choices.length > 0 && (
          <div className="mt-1.5 mb-2 flex flex-wrap items-center gap-1.5">
            {choices.map((choice, index) => (
              <button
                key={choiceKeys[index]}
                type="button"
                disabled={busy}
                className={cn(AE_BTN, index === recommended ? PRIMARY : AE_BTN_OTHER)}
                onClick={() => send(choice)}
                data-testid="ae-q-choice"
              >
                {choice}
                {badge(index)}
              </button>
            ))}
            {/* Desktop (5A): Explain more at the end of the choice row. */}
            {inChoiceRow && explainControl && (
              <>
                <span className="flex-1 max-md:hidden" />
                {explainControl}
              </>
            )}
          </div>
        )
      )}
      {/* The answer row stays in view at the bottom of a phone's pane while a long card scrolls,
          unless the pane is too short for it (keyboard up, landscape): then it scrolls along. */}
      <div
        ref={answerRow}
        className={pinFits ? cn(PINNED_ROW, neutral ? PINNED_NEUTRAL : PINNED) : undefined}
        data-pinned={pinFits ? "" : undefined}
        data-testid="ae-q-answer-row"
      >
        {prompt ? (
          <>
            <textarea
              ref={replyRef as RefObject<HTMLTextAreaElement | null>}
              {...replyProps}
              rows={2}
              placeholder="Paste the results, or type an answer…"
              className={cn(PASTE, "mt-1.5")}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                send(reply);
              }}
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {!inChoiceRow && explainControl}
              <span className="flex-1" />
              <button
                type="button"
                className={BTN}
                disabled={busy}
                onClick={() => send("Done")}
                data-testid="ae-q-nothing"
              >
                Done, nothing to paste
              </button>
              <button
                type="button"
                className={cn(AE_BTN, PRIMARY)}
                disabled={busy || (!reply.trim() && attachments.files.length === 0)}
                onClick={() => send(reply)}
                data-testid="ae-q-send"
              >
                Send
              </button>
            </div>
          </>
        ) : (
          // Explain more drops under the box on a narrow card, so the box keeps its width.
          <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2">
            <input
              ref={replyRef as RefObject<HTMLInputElement | null>}
              {...replyProps}
              type="text"
              maxLength={AE_CARD_ANSWER_MAX}
              enterKeyHint="send"
              placeholder={placeholder}
              className={cn(INPUT, T44, "basis-[200px]")}
              onKeyDown={(event) => {
                // Enter would submit the composer's form around the dock.
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                send(reply);
              }}
            />
            {!inChoiceRow && explainControl}
            {/* Jump beside the reply box at every width (5A). */}
            <span className="flex shrink-0 items-center justify-end gap-2">{tail}</span>
          </div>
        )}
        <ComposerAttachments
          files={attachments.files}
          onRemove={attachments.removeFile}
          className="mt-1.5 px-0 pb-0"
        />
        {attachments.attachmentError !== null && (
          <ComposerFeedbackRow
            tone="error"
            role="alert"
            className="mx-0 mt-1 pb-0 text-[12.5px]"
            data-testid="ae-q-attach-error"
          >
            {attachments.attachmentError}
          </ComposerFeedbackRow>
        )}
        {prompt && <div className="mt-1 flex items-center justify-end gap-2">{tail}</div>}
      </div>
      {busy && (
        <p
          role="status"
          className={cn("mt-1.5 text-xs", gone || retry ? AMBER_TEXT : "text-muted-foreground")}
          data-testid="ae-q-note"
        >
          {gone
            ? "Answered elsewhere"
            : retry
              ? "Not sent, in your queue (Retry)"
              : queuedAt
                ? `Answered, in your queue (${aeOrdinal(queuedAt)})`
                : AE_READING_ANSWER}
        </p>
      )}
      {viewer && (
        <AePictureViewer
          pictures={viewer.pick && choicePictures ? choicePictures : stripPictures}
          captions={
            viewer.pick && choicePictures
              ? choices
              : stripPictures.map((picture) => aeWaitingPictureName(picture.path))
          }
          index={viewer.index}
          onIndex={(index) => setViewer({ ...viewer, index })}
          onClose={() => setViewer(null)}
          onPick={
            viewer.pick && choicePictures && !busy
              ? (index) => {
                  setViewer(null);
                  send(choices[index]);
                }
              : undefined
          }
        />
      )}
    </article>
  );
}

/**
 * "Replaced an older question · Undo" on the newer card, for as long as the server keeps the
 * older one restorable. Undo asks the server to put it back and tells the chat.
 */
function ReplacedLine({ item }: { item: AeWaitingItem }) {
  // Read once a render; the line drops out on the next poll after the window closes.
  const [nowMs] = useState(() => Date.now());
  const rows = useAeReplacedBy(item.id, nowMs);
  const queryClient = useQueryClient();
  // Stays set after a restore, so a second press cannot send the restore line again.
  const [busy, setBusy] = useState(false);
  const row = rows[0];
  if (!row || !item.session_id) return null;
  const undo = () => {
    setBusy(true);
    aeRestoreCard(row.id, item.session_id!).then(
      () => void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY }),
      (error: unknown) => {
        setBusy(false);
        showToast(
          `Could not put the older question back: ${error instanceof Error ? error.message : "try again"}.`,
        );
      },
    );
  };
  return (
    <p className="mt-1 text-xs text-muted-foreground" data-testid="ae-q-replaced">
      <span title={row.text}>Replaced an older question</span>
      {" · "}
      <button
        type="button"
        className="cursor-pointer text-link hover:underline focus-visible:underline focus-visible:outline-none disabled:opacity-50 max-md:min-h-11"
        disabled={busy}
        onClick={undo}
        data-testid="ae-q-replaced-undo"
      >
        Undo
      </button>
    </p>
  );
}

/**
 * One other open question or step: kind, words (two lines at most), time, its action and Jump.
 * Answer and Open open it as the full card in place; a task or step with no choices takes Done
 * at once, and a vote with a page opens the page.
 */
export function AlsoWaitingRow({
  item,
  onAnswer,
  onJump,
  from = null,
}: {
  item: AeWaitingItem;
  /** The family chat that asked, by name; null for this chat's own. */
  from?: string | null;
  /** Open this question as the full card in place. */
  onAnswer: () => void;
  onJump: () => void;
}) {
  const showPage = useAeOpenPage();
  const queued = useChatStore((st) => st.queuedMessages);
  useAeActionsInFlight();
  const when = aeWaitingWhen(item.asked_at);
  const tick = aeReadingNote(item, queued);
  const doneNow = item.kind === "task" && item.choices.length === 0;
  const openPage = item.kind === "vote" && item.page && item.session_id;
  const action = doneNow ? "Done" : item.kind === "look" && !openPage ? "Open" : "Answer";
  const act = () => {
    if (doneNow) {
      try {
        aeAnswerItem(item, "Done");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not queue it; try again.");
      }
      return;
    }
    if (openPage) {
      showPage(item.session_id!, item.page!);
      return;
    }
    onAnswer();
  };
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
          <div className="min-w-0">
            {from && (
              <span
                className="block truncate text-xs text-muted-foreground"
                title={from}
                data-testid="ae-q-from"
              >
                {from}
              </span>
            )}
            <span className="line-clamp-2 wrap-anywhere" title={item.text}>
              <AeLinkedText text={item.text} />
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          {tick ? (
            <span
              className={cn("text-[12.5px] whitespace-nowrap", AMBER_TEXT)}
              data-testid="ae-q-row-tick"
            >
              ✓ {tick}
            </span>
          ) : (
            <>
              {when && (
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  since {when}
                </span>
              )}
              {openPage && (
                // The page opens in the viewer; Answer opens the card here, with its reply box.
                <button
                  type="button"
                  className={cn(BTN, T44, "px-[9px] py-px text-[12.5px] whitespace-nowrap")}
                  onClick={act}
                  aria-label={`Open page: ${item.text}`}
                  data-testid="ae-q-open-page"
                >
                  Open page
                </button>
              )}
              <button
                type="button"
                className={cn(BTN, T44, "px-[9px] py-px text-[12.5px] whitespace-nowrap")}
                onClick={openPage ? onAnswer : act}
                aria-label={`${action}: ${item.text}`}
                data-testid="ae-q-answer"
              >
                {action}
              </button>
            </>
          )}
          {item.url && (
            <button
              type="button"
              className={cn(JUMP, T44)}
              onClick={onJump}
              aria-label={`Jump: ${item.text}`}
              data-testid="ae-q-row-jump"
            >
              Jump ›
            </button>
          )}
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
function MoreBlock({
  text,
  asked,
  neutral,
  onAsk,
}: {
  text: string;
  asked: boolean;
  neutral: boolean;
  onAsk: () => void;
}) {
  const accent = neutral ? "text-muted-foreground" : AMBER_TEXT;
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <div
      className={cn(
        "mb-2 rounded-r-lg border-l-[3px] bg-black/[0.04] px-2.5 py-[7px] text-[13px] text-foreground/90 dark:bg-black/[0.16] dark:text-[#d6d8de]",
        neutral ? "border-foreground/30" : "border-amber-500 dark:border-[#e8a23a]",
      )}
      data-testid="ae-q-more"
    >
      <h4 className={cn("mb-[3px] text-[11px] font-semibold tracking-[0.08em] uppercase", accent)}>
        More from the chat
      </h4>
      {paragraphs.map((paragraph, index) => (
        // oxlint-disable-next-line no-array-index-key -- stored words, never reordered
        <p key={index} className="mb-1 whitespace-pre-line wrap-anywhere">
          <AeLinkedText text={paragraph} />
        </p>
      ))}
      <p className="mb-0">
        {asked ? (
          <span role="status" className={cn("text-[12.5px]", accent)}>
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

/** A key per value that stays unique when the same value comes twice. */
function repeatKeys(values: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const n = seen.get(value) ?? 0;
    seen.set(value, n + 1);
    return `${n}:${value}`;
  });
}
