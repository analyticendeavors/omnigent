// Everything that waits on the owner, one list (omnigent-ae, 2026-12-09): `GET /v1/ae/cards/waiting`
// answers question cards (`ask_later`), the progress steps on the owner, pull requests ready to
// merge and stopped chats. The sidebar marks a chat with an open question card from it, and a
// turn-end notification says the chat's card, and a chat's own question cards are answered in
// place through `POST /v1/ae/cards/{id}/answer`, which posts the answer into the asking chat. A
// step, a merge or a stopped chat carries a prefixed id; only the rest are question cards.

import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { aeBindWaitingClient, aeHoldActs, aeHoldLineAnswers } from "@/lib/aeServerQueue";
import { aeHoldFixes, aeListedChats } from "@/lib/aeConflictFix";
import { AeOpenCounts, aePromptsOf } from "@/lib/aeOpenCounts";
import { aeResetWaitingMemo, aeWaitingMemo } from "@/lib/aeWaitingMemo";
import { fetchFileContent, fileContentToBlob } from "@/hooks/useFileContent";
import { acquireChatImage, type ChatImageResult } from "@/lib/aeChatImageCache";
import {
  aeYourMoves,
  type AeProgressCheckpoint,
  type AeProgressView,
  aeProgressSteps,
} from "@/lib/aeProgress";
import { authenticatedFetch } from "@/lib/identity";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";
import { aeWithoutRunning } from "@/lib/aeStoppedDismiss";
import { aeStoppedPrune } from "@/lib/aeStoppedSent";

export type AeWaitingKind =
  | "decide"
  | "task"
  | "look"
  | "vote"
  | "run"
  | "merge"
  | "conflict"
  | "stopped"
  | "prompt"
  | "stuck"
  | "secret"
  | "access"
  | "rabbit"
  | "start";

export interface AeWaitingPicture {
  path: string;
  session_id: string;
}

export interface AeWaitingItem {
  id: string;
  kind: AeWaitingKind | string;
  text: string;
  choices: string[];
  pictures: AeWaitingPicture[];
  session_id: string | null;
  session_title: string | null;
  /** Epoch seconds. */
  asked_at: number;
  /** `/c/<sid>`, `/c/<sid>?message=<id>`, or a pull request's GitHub URL. */
  url: string;
  /** A line per choice, same length as `choices`; "" where a choice has none. */
  choice_details?: string[];
  /** A card's extra words; for a `run` card, the paste-ready desktop prompt. */
  more?: string | null;
  /** A vote card's page: its absolute path on the box. */
  page?: string | null;
  /** A vote card's short tag ([a-z0-9-]{3,40}). */
  tag?: string | null;
  /** The user asked the chat to explain this card. */
  explain_asked?: boolean;
  /** A delivered user message answered this item; the chat has not settled it yet, so no one's move. */
  answered_pending?: boolean;
  /** The item's chat is stopped. */
  session_stopped?: boolean;
  /** A `stopped` item: its last-error code ("" when none); missing from an older server. */
  code?: string | null;
  /** A `stopped` item: the bare cause phrase; missing from an older server. */
  reason?: string | null;
  /** A step's own id and chat, apart from the prefixed `id`. */
  step_id?: string;
  /** Tick several choices and Send; the answer is the picked choices joined by commas. */
  multi_select?: boolean;
  /** The recommended choice's index; null or missing when the asker recommends none. */
  recommended?: number | null;
  /** One picture per choice, aligned to `choices`; missing or empty when none. */
  choice_pictures?: AeWaitingPicture[];
  /** A `conflict` item: whether the branch is one a chat may push to (not a fork, ours). */
  can_fix?: boolean;
  /** A `conflict` item: when Fix conflicts was last sent for this head (epoch seconds). */
  fix_sent_at?: number | null;
  /** A `conflict` item its chat has first turn at (new, or a busy chat): listed, never counted. */
  with_chat?: boolean;
  /** A `conflict` item whose fix is sent and still the chat's: listed, never counted. */
  fixing?: boolean;
  /** A fixing conflict: the chat the line went to, its title when the caller may see it. */
  fix_sent_to?: string | null;
  fix_sent_to_title?: string | null;
  /** A fixing conflict: whether that chat is running or waiting now. */
  fix_chat_busy?: boolean;
  /** A look card: the head GitHub has now, when the server read one. */
  live_head?: string | null;
  /** The ids of the replaced cards this card now carries. */
  replaces?: string[];
  /** A look card's bound pull request as the server read it: {repo, number, sha, title}. */
  merge_pr?: unknown;
  /** A merge wait's pull request facts as the server read them (`prstep:` items); else null. */
  pr?: unknown;
  /**
   * A merge wait, or a look card, whose Merge for me yes is in at the head: listed, never counted
   * or on the owner. A look card then carries `pr` too, for the timeline's merging row.
   */
  merging?: boolean;
  /**
   * A merge wait whose checks have not all passed (or a draft), 2026-12-22, or a look card with
   * nothing the owner can press yet, which carries `pr` too: listed for the timeline's quiet
   * line, never counted or on the owner until it is ready or stalls.
   */
  getting_ready?: boolean;
  /** A look card whose yes is in, but nothing has run for a while: the gate stopped. */
  merge_stalled?: boolean;
  /** Why a look card's press, held through GitHub's limit, came back without a yes. */
  kept_ended?: string | null;
  /** A look card's changed file that only the owner's own Merge gets past the gate. */
  own_press?: string | null;
  /** The chat this item's family hangs from (its lead, or itself). */
  family_root?: string | null;
  /** "open", or "queued" in the list's `queued` array: the owner acted, the chat has not heard. */
  state?: "open" | "queued";
  /** A queued item's entry in the server's answer queue, for Undo. */
  queue_id?: string;
  /** The line the queued act posts. */
  queued_line?: string;
  /** Epoch seconds the act was queued. */
  queued_at?: number;
  /** "answer", "dismiss" or "step". */
  queued_act?: string;
  /** An act that came back from a failed send: what went wrong. */
  queue_error?: string;
  /** A `prompt` item: the pop-up's elicitation id. */
  elicitation_id?: string;
  /** A `prompt` item: the tool that asks. */
  tool_name?: string | null;
  /** A `prompt` item: a question that needs words, not a tool approval. */
  is_question?: boolean;
  /** A `start` item: the start card's id and the title of the chat it would start. */
  start_id?: string;
  start_title?: string;
  /** A `rabbit` item: the seconds the chat's own turns ran when it asked. */
  work_s?: number;
  /** A `rabbit` item: the owner's messages when it asked. */
  messages?: number;
  /** A `rabbit` item: the chat can hand its work to a new one. */
  can_hand_off?: boolean;
}

/** A card a newer one replaced, restorable until `undo_until` (epoch seconds). */
export interface AeReplacedRow {
  id: string;
  kind: string;
  text: string;
  session_id: string;
  session_title: string | null;
  replaced_by: string;
  replaced_by_text: string | null;
  replaced_at: number;
  undo_until: number;
}

export interface AeWaitingList {
  items: AeWaitingItem[];
  counts: Partial<Record<AeWaitingKind, number>>;
  total: number;
  /** Sources that could not be read in full. */
  degraded: string[];
  /** Replaced cards still restorable; never counted. */
  replaced?: AeReplacedRow[];
  /** Acts the owner made that wait to be posted; never counted. */
  queued: AeWaitingItem[];
  /** The server's one count rule, per chat and per family root. */
  counts_by_session: Record<string, number>;
  counts_by_family: Record<string, number>;
}

export { AE_WAITING_QUERY_KEY };
/** The dock's own cadence for its pull request cards (AE_PR_POLL_MS); never faster. */
export const AE_WAITING_POLL_MS = 30_000;
/** The waiting list's own read while the tab is visible: an unchanged list costs a 304. */
export const AE_WAITING_LIST_POLL_MS = 5_000;
/** A notification's body is cut here, like the approval toast's line. */
export const AE_WAITING_NOTIFY_CHARS = 120;
/**
 * Longest answer the server takes: `cards.ANSWER_MAX` in ae_omni_policies, checked by
 * `answer_card` (the `CardAnswer.answer` field's own bound, 20000, is looser).
 */
export const AE_CARD_ANSWER_MAX = 2000;
/** Largest picture drawn in a card, the chat's inline image bound. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

export const AE_WAITING_KIND_LABEL: Record<AeWaitingKind, string> = {
  decide: "DECIDE",
  task: "TASK",
  look: "LOOK",
  vote: "VOTE",
  run: "DESKTOP",
  prompt: "POP-UP",
  stuck: "STUCK",
  secret: "SECRET",
  access: "ACCESS",
  rabbit: "CHECK",
  start: "START",
  merge: "MERGE",
  conflict: "CONFLICT",
  stopped: "STOPPED",
};

export function aeWaitingKindLabel(kind: string): string {
  return AE_WAITING_KIND_LABEL[kind as AeWaitingKind] ?? kind.toUpperCase();
}

const CARD_KINDS: ReadonlySet<string> = new Set(["decide", "task", "look", "vote", "run"]);
const CARD_ORDER: Record<string, number> = { decide: 0, vote: 1, run: 2, task: 3, look: 4 };
// A `conflict:` item is a pull request's state, never a card: nothing answers or clears it.
// A pop-up (`prompt:`) or a chat whose pop-up is gone (`stuck:`) is answered in its chat, never as a card.
// A secret request (`secret:`) is answered in the vault card of its chat and nowhere else.
// An access request (`access:`) the same, in the access card.
// A rabbit hole check (`rabbit:`) is answered by its own card's buttons, a start card (`start:`) too.
const PREFIXES = [
  "step:",
  "prstep:",
  "merge:",
  "conflict:",
  "stopped:",
  "prompt:",
  "stuck:",
  "secret:",
  "access:",
  "rabbit:",
  "start:",
];

/** A progress step, never a card: a step on the user, or a merge wait the server read (`prstep:`). */
export const aeIsStepId = (id: string) => id.startsWith("step:") || id.startsWith("prstep:");

/** A question card, not a step, a merge or a stopped chat. */
export function aeWaitingIsCard(item: Pick<AeWaitingItem, "id">): boolean {
  return !PREFIXES.some((prefix) => item.id.startsWith(prefix));
}

/**
 * Question cards first, `decide`, `vote`, `run`, `task` then `look`, oldest first
 * inside a kind; every other item keeps the server's order after them.
 */
export function aeWaitingOrder(items: readonly AeWaitingItem[]): AeWaitingItem[] {
  const cards = items
    .filter(aeWaitingIsCard)
    .sort(
      (a, b) =>
        (CARD_ORDER[a.kind] ?? 5) - (CARD_ORDER[b.kind] ?? 5) ||
        (a.asked_at || Infinity) - (b.asked_at || Infinity),
    );
  return [...cards, ...items.filter((item) => !aeWaitingIsCard(item))];
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** "8:51 AM" today, "Dec 7" before; empty when the time is unknown. */
export function aeWaitingWhen(askedAt: number, nowMs = Date.now(), locale?: string): string {
  if (!askedAt) return "";
  const at = new Date(askedAt * 1000);
  return sameDay(at, new Date(nowMs))
    ? at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : at.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** A picture's caption: its file name without the extension. */
export function aeWaitingPictureName(path: string): string {
  const base = path.split("/").pop() ?? path;
  const name = base.replace(/\.[^.]+$/, "");
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : base;
}

/** Whether a wait is `sessionId`'s own: its chat, or a chat in `family` (the ones it started). */
export function aeWaitingIsOwn(
  item: Pick<AeWaitingItem, "session_id">,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): boolean {
  if (!sessionId || !item.session_id) return false;
  return item.session_id === sessionId || Boolean(family?.has(item.session_id));
}

/** The waiting item a timeline step names: its card, or the step itself. */
export function aeWaitingForStep(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  step: { id: string; cardId?: string | null },
  family?: ReadonlySet<string>,
): AeWaitingItem | null {
  if (!items || !sessionId) return null;
  return (
    items.find(
      (item) =>
        aeWaitingIsOwn(item, sessionId, family) &&
        ((step.cardId && item.id === step.cardId) || item.id === `step:${sessionId}:${step.id}`),
    ) ?? null
  );
}

/**
 * One chat's open question cards and its family chats' (`decide`, `task`, `look`, `vote`,
 * `run`; never a step, a merge, a stopped chat, or a look card whose merge is under way or that
 * has nothing to press yet), newest first: the newest is the card shown in full. `typingId`, the
 * card a reply is being typed for, stays when it stops being pressable (a push while typing).
 */
export function aeChatQuestions(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
  typingId?: string | null,
): AeWaitingItem[] {
  if (!items || !sessionId) return [];
  return items
    .filter(
      (item) =>
        aeWaitingIsOwn(item, sessionId, family) &&
        !item.merging &&
        (!item.getting_ready || item.id === typingId) &&
        CARD_KINDS.has(item.kind) &&
        aeWaitingIsCard(item),
    )
    .sort((a, b) => b.asked_at - a.asked_at);
}

/**
 * The waits on the user that can be answered now and that belong to no question card: a step
 * that names a card shows only as that card, so it is left out here whether or not the card is
 * listed. A named card that is not listed was answered or closed, and the progress view is only
 * older than the list; drawing its step would ask for the answer again (2026-12-16). So is a
 * wait on a pull request's merge: the merge ends it, never a Done.
 */
export function aeMovesWithoutCard(
  view: AeProgressView | null | undefined,
  questions: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): AeProgressCheckpoint[] {
  if (!view?.plan) return [];
  return aeYourMoves(view).filter(
    (step) => !onMerge(step) && !step.cardId && !coveredBy(questions, sessionId, step, family),
  );
}

/** A listed card covers its step. */
function coveredBy(
  questions: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
  step: AeProgressCheckpoint,
  family?: ReadonlySet<string>,
): boolean {
  return aeWaitingForStep(questions, sessionId, step, family) !== null;
}

const onMerge = (step: AeProgressCheckpoint) => step.owner.startsWith("pr:");

/** The waiting list's ids for this chat's merge waits, which are never a row. */
export function aeMergeWaitIds(
  view: AeProgressView | null | undefined,
  sessionId: string | null | undefined,
): ReadonlySet<string> {
  if (!view || !sessionId) return new Set();
  return new Set(
    aeProgressSteps(view)
      .filter(onMerge)
      .map((step) => `step:${sessionId}:${step.id}`),
  );
}

/**
 * The list's per-chat counts: the server's `counts_by_session`, or, from a server that sends
 * none, the same fold it makes (every listed item that names a chat counts once).
 */
export function aeCountsBySession(
  list: Partial<Pick<AeWaitingList, "counts_by_session" | "items">> | undefined,
): Record<string, number> {
  if (!list) return {};
  if (list.counts_by_session) return list.counts_by_session;
  const out: Record<string, number> = {};
  for (const item of list.items ?? []) {
    if (item.session_id && aeWaitsOnOwner(item))
      out[item.session_id] = (out[item.session_id] ?? 0) + 1;
  }
  return out;
}

/** The server's count for a chat and the chats it started: the one rule every surface reads. */
export function aeListCount(
  list: Partial<Pick<AeWaitingList, "counts_by_session" | "items">> | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): number {
  if (!list || !sessionId) return 0;
  const ids = new Set([sessionId, ...(family ?? [])]);
  let total = 0;
  const counts = aeCountsBySession(list);
  for (const id of ids) total += counts[id] ?? 0;
  return total;
}

/**
 * The track's "N on you": the list's count for this chat and its family, nothing of its own.
 * Before the first read of the list it shows `unread`, the progress record's own count, which
 * the server builds from the same list (round 4 S1.7).
 */
export function aeOnYouCount(
  list: Partial<Pick<AeWaitingList, "counts_by_session" | "items">> | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
  unread = 0,
): number {
  if (!list) return sessionId ? unread : 0;
  return aeListCount(list, sessionId, family);
}

/**
 * The track's two pills for this chat and its family, out of the one count: `paused`, the
 * pop-ups on the list (or the chat's own, `popups`, while the list lags), and `onYou`, the rest.
 */
export function aeOnYouParts(
  list: Partial<Pick<AeWaitingList, "counts_by_session" | "items">> | undefined,
  sessionId: string | null | undefined,
  family: ReadonlySet<string> | undefined,
  unread: number,
  popups: number,
): { paused: number; onYou: number } {
  if (!list || !sessionId)
    return { paused: popups, onYou: aeOnYouCount(list, sessionId, family, unread) };
  const counts = aeOpenCardCounts(list);
  let listed = 0;
  let rest = 0;
  for (const id of new Set([sessionId, ...(family ?? [])])) {
    listed += counts.prompts.get(id) ?? 0;
    rest += counts.get(id) ?? 0;
  }
  return { paused: Math.max(listed, popups), onYou: rest };
}

/** Where a step's Jump goes: the message that set its ask; null when none is named. */
export function aeStepMessageUrl(
  view: AeProgressView,
  sessionId: string | null | undefined,
  step: AeProgressCheckpoint,
): string | null {
  if (!sessionId) return null;
  const messageId = view.asks.find((ask) => ask.checkpoints.includes(step))?.messageId;
  return messageId
    ? `/c/${encodeURIComponent(sessionId)}?message=${encodeURIComponent(messageId)}`
    : null;
}

/**
 * A card's words as a bold question and a muted detail: the server stores one line, so the
 * split is after the first "?" that more words follow; otherwise it is all question.
 */
export function aeQuestionParts(text: string): { question: string; detail: string } {
  // A "? " inside a `[words](url)` link is the link's, not the end of the question.
  const end = [...text.matchAll(/\[[^[\]\n]+\]\(\S+\)|\? /g)].find((m) => m[0] === "? ");
  if (!end) return { question: text, detail: "" };
  const at = end.index;
  const detail = text.slice(at + 2).trim();
  return detail ? { question: text.slice(0, at + 1), detail } : { question: text, detail: "" };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// The last full answer and its tag: a 304 hands back the same object, so nothing re-renders.

const record = (raw: unknown): Record<string, number> =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, number>) : {};

/** The list as the server sent it, every field defaulted. */
export function aeReadWaitingList(body: Partial<AeWaitingList> | null): AeWaitingList {
  const items = Array.isArray(body?.items) ? body.items : [];
  return {
    items,
    counts: body?.counts ?? {},
    total: typeof body?.total === "number" ? body.total : items.length,
    degraded: Array.isArray(body?.degraded) ? body.degraded : [],
    replaced: Array.isArray(body?.replaced) ? body.replaced : [],
    queued: Array.isArray(body?.queued) ? body.queued : [],
    counts_by_session: aeCountsBySession({
      items,
      counts_by_session: body?.counts_by_session ? record(body.counts_by_session) : undefined,
    }),
    counts_by_family: record(body?.counts_by_family),
  };
}

export async function fetchAeWaiting(): Promise<AeWaitingList> {
  const startedMs = Date.now();
  const headers: Record<string, string> = {};
  const memo = aeWaitingMemo;
  if (memo.tag && memo.list) headers["If-None-Match"] = memo.tag;
  const res = await authenticatedFetch("/v1/ae/cards/waiting", { method: "GET", headers });
  // What this tab did since the read began is applied to it again: items a waiting line answers
  // (until it sends), posted acts, sent fixes and chats seen running.
  const held = (list: AeWaitingList) =>
    aeWithoutRunning(
      aeHoldFixes(aeHoldActs(aeHoldLineAnswers(list), startedMs), startedMs),
      startedMs,
    );
  if (res.status === 304 && memo.list) return held(memo.list);
  if (!res.ok) throw new Error(`Could not read what waits on you (${res.status})`);
  const list = aeReadWaitingList((await readJson(res)) as Partial<AeWaitingList> | null);
  memo.tag = res.headers?.get?.("ETag") ?? null;
  memo.list = list;
  // A stopped chat that left the list starts clean when it stops again.
  aeStoppedPrune(list);
  return held(list);
}

/** Test seam: forget the last tag. */
export function aeResetWaitingTag(): void {
  aeResetWaitingMemo();
}

/**
 * What waits on the owner by chat id: the server's `counts_by_session` split in two. The map holds
 * what is not a pop-up; `prompts` holds the pop-ups, which pause the chat. The two add up to the
 * server's count, so every surface shows the one number (review round 1, G2).
 */
export function aeOpenCardCounts(
  list: Partial<Pick<AeWaitingList, "items" | "counts_by_session">>,
): AeOpenCounts {
  const popups = new Map<string, number>();
  for (const item of list.items ?? []) {
    if (item.kind === "prompt" && item.session_id) {
      popups.set(item.session_id, (popups.get(item.session_id) ?? 0) + 1);
    }
  }
  const counts = new AeOpenCounts();
  for (const [id, n] of Object.entries(aeCountsBySession(list))) {
    const paused = Math.min(popups.get(id) ?? 0, n);
    if (paused > 0) counts.prompts.set(id, paused);
    if (n > paused) counts.set(id, n - paused);
  }
  return counts;
}

const NO_CARDS: ReadonlyMap<string, number> = new Map();
// One count per read of the list, however many sidebar rows ask.
const countsByList = new WeakMap<AeWaitingList, Map<string, number>>();

function countsOf(list: AeWaitingList | undefined): ReadonlyMap<string, number> {
  if (!list) return NO_CARDS;
  let counts = countsByList.get(list);
  if (!counts) {
    counts = aeOpenCardCounts(list);
    countsByList.set(list, counts);
  }
  return counts;
}

// The one poller (the sidebar's session list): the dock's cadence, paused while the tab is hidden.
const WAITING_POLL = {
  queryKey: AE_WAITING_QUERY_KEY,
  queryFn: fetchAeWaiting,
  refetchInterval: AE_WAITING_LIST_POLL_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: "always",
  staleTime: 0,
  retry: false,
} as const;

// Every other reader only follows the cache: it never reads the list itself (no timer, no read
// on mount, focus or reconnect), so a folded rail or a canvas card costs no request.
const WAITING_CACHE = {
  queryKey: AE_WAITING_QUERY_KEY,
  queryFn: fetchAeWaiting,
  enabled: false,
  staleTime: 10_000,
  retry: false,
} as const;

/**
 * Open question cards by chat id; empty until the list is read or when it cannot be.
 * Exactly one caller passes `poll` (the sidebar's session list); the rest follow its reads.
 */
export function useAeOpenCardCounts({ poll = false } = {}): ReadonlyMap<string, number> {
  return countsOf(useQuery(poll ? WAITING_POLL : WAITING_CACHE).data);
}

/** One chat's open question cards, from the same shared list. */
export function useAeOpenCards(sessionId: string): number {
  return (
    useQuery({ ...WAITING_CACHE, select: (list) => countsOf(list).get(sessionId) ?? 0 }).data ?? 0
  );
}

/** One chat's pop-ups on the shared list; undefined until the list is read. */
export function useAeOpenPrompts(sessionId: string): number | undefined {
  return useQuery({ ...WAITING_CACHE, select: (list) => aePromptsOf(countsOf(list), sessionId) })
    .data;
}

/** The list's open items: what the dock, the track and the inbox draw. Queued acts are apart. */
export function useAeWaitingShown(): readonly AeWaitingItem[] | undefined {
  return useAeWaitingList().data?.items;
}

/** The older cards `cardId` replaced that can still be put back, as of `nowSec`. */
export function aeReplacedBy(
  rows: readonly AeReplacedRow[] | undefined,
  cardId: string,
  nowSec: number,
): AeReplacedRow[] {
  return (rows ?? []).filter((row) => row.replaced_by === cardId && row.undo_until > nowSec);
}

/** The older cards a card replaced, still restorable, from the shared list. */
export function useAeReplacedBy(cardId: string, nowMs: number): AeReplacedRow[] {
  return aeReplacedBy(useAeWaitingList().data?.replaced, cardId, nowMs / 1000);
}

/** The whole list, following the sidebar's poller (this hook never reads the list itself). */
export function useAeWaitingList() {
  aeBindWaitingClient(useQueryClient());
  return useQuery(WAITING_CACHE);
}

/**
 * Rereads the waiting list when a chat that has an open card changes, so an answered or closed
 * card's mark clears without waiting for the poll: at once, then at most once per `gapMs`. A
 * change inside the gap is read at its end, unless the read before it already cleared that chat.
 */
export function aeWaitingRefresher(queryClient: QueryClient, gapMs = 5_000) {
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const held = new Set<string>();
  const marked = (ids: Iterable<string>) => {
    const list = queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY);
    const counts = countsOf(list);
    // An uncounted item (a merge under way, a fix sent) also clears on a reread.
    const listed = aeListedChats(list);
    for (const id of ids) if (counts.has(id) || listed.has(id)) return true;
    return false;
  };
  const invalidate = () => {
    last = Date.now();
    // A read already on its way finishes: on a busy box it takes longer than the gap, and a
    // working chat that restarted it each time kept the list old until a reload (2026-12-16). The
    // poll reads again after it.
    void queryClient.invalidateQueries(
      { queryKey: AE_WAITING_QUERY_KEY },
      { cancelRefetch: false },
    );
  };
  return {
    changed(ids: Iterable<string>) {
      const hit = [...ids].filter((id) => marked([id]));
      if (hit.length === 0) return;
      const wait = last + gapMs - Date.now();
      if (wait <= 0 && timer === null) return invalidate();
      for (const id of hit) held.add(id);
      timer ??= setTimeout(() => {
        timer = null;
        const still = marked(held);
        held.clear();
        if (still) invalidate();
      }, wait);
    },
    dispose() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      held.clear();
    },
  };
}

/**
 * A chat's question card kept on screen after it left the waiting list: its reply was being
 * typed when it was answered elsewhere. The pane and the dock's tray stay open on it until
 * Dismiss clears it.
 */
export interface AeCardHold {
  item: AeWaitingItem;
}

const holdKey = (sessionId: string) => ["ae", "card-hold", sessionId] as const;

/** This chat's held card, kept in the query cache so the pane and the dock both see it. */
export function useAeCardHold(sessionId: string | null | undefined): AeCardHold | null {
  return (
    useQuery({
      queryKey: holdKey(sessionId ?? ""),
      queryFn: () => null as AeCardHold | null,
      enabled: false,
      staleTime: Infinity,
    }).data ?? null
  );
}

/** This chat's held card as the cache has it now, read once without following it. */
export function aeCardHoldOf(queryClient: QueryClient, sessionId: string): AeCardHold | null {
  return queryClient.getQueryData<AeCardHold | null>(holdKey(sessionId)) ?? null;
}

export function aeSetCardHold(
  queryClient: QueryClient,
  sessionId: string,
  hold: AeCardHold | null,
): void {
  const was = aeCardHoldOf(queryClient, sessionId);
  // A keystroke rewrites the same hold: skip it, so the dock does not render again for it.
  if (was?.item === hold?.item) return;
  queryClient.setQueryData(holdKey(sessionId), hold);
}

/**
 * The open question card or secret request of a chat whose turn just ended, for its notification: the first in
 * card order, asked at or after `sinceMs` (when the chat last started running), so an
 * old card does not take over every later turn-end. Reads the list once (a cached read from the
 * last 10 s is reused); any failure is "none", so the notification falls back to its usual text.
 */
export async function aeWaitingCardFor(
  queryClient: QueryClient,
  sessionId: string,
  sinceMs = -Infinity,
): Promise<AeWaitingItem | null> {
  try {
    const list = await queryClient.fetchQuery({
      queryKey: AE_WAITING_QUERY_KEY,
      queryFn: fetchAeWaiting,
      staleTime: 10_000,
    });
    return (
      aeWaitingOrder(list.items).find(
        (item) =>
          (aeWaitingIsCard(item) || item.kind === "secret" || item.kind === "access") &&
          aeWaitsOnOwner(item) &&
          item.session_id === sessionId &&
          item.asked_at * 1000 >= sinceMs,
      ) ?? null
    );
  } catch {
    return null;
  }
}

/** Cut to the notification's length, with an ellipsis. */
export function aeNotifyText(text: string, max = AE_WAITING_NOTIFY_CHARS): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function rasterType(path: string): string | null {
  const ext = /\.(png|jpe?g|gif|webp)$/i.exec(path)?.[1].toLowerCase();
  return ext ? `image/${ext === "jpg" ? "jpeg" : ext}` : null;
}

/**
 * A card's picture through the bounded file read the chat's inline images use (never a
 * download URL), shared with them through the image cache.
 */
export function aeAcquireWaitingPicture(picture: AeWaitingPicture): {
  promise: Promise<ChatImageResult>;
  release: () => void;
} {
  return acquireChatImage(picture.session_id, picture.path, async () => {
    const data = await fetchFileContent(picture.session_id, picture.path);
    if (data.truncated || data.bytes > MAX_PICTURE_BYTES) return { kind: "too-large" };
    const type = rasterType(picture.path);
    if (!type) return { kind: "failed" };
    return {
      kind: "ready",
      src: URL.createObjectURL(fileContentToBlob({ ...data, content_type: type })),
    };
  });
}
