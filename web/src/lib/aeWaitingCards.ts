// Everything that waits on the owner, one list (omnigent-ae, 2026-12-09): `GET /v1/ae/cards/waiting`
// answers question cards (`ask_later`), the progress steps on the owner, pull requests ready to
// merge and stopped chats. The sidebar marks a chat with an open question card from it, and a
// turn-end notification says the chat's card, and a chat's own question cards are answered in
// place through `POST /v1/ae/cards/{id}/answer`, which posts the answer into the asking chat. A
// step, a merge or a stopped chat carries a prefixed id; only the rest are question cards.

import { type QueryClient, useQuery } from "@tanstack/react-query";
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
import { aeAnsweredHidden, aeShownItems, useAeAnsweredHere } from "@/lib/aeAnsweredHere";

export type AeWaitingKind =
  "decide" | "task" | "look" | "vote" | "run" | "merge" | "conflict" | "stopped";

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
  /** A delivered user message carried this item's marker; the chat has not settled it yet. */
  answered_pending?: boolean;
  /** The item's chat is stopped. */
  session_stopped?: boolean;
  /** A step's own id and chat, apart from the prefixed `id`. */
  step_id?: string;
  /** The recommended choice's index; null or missing when the asker recommends none. */
  recommended?: number | null;
  /** One picture per choice, aligned to `choices`; missing or empty when none. */
  choice_pictures?: AeWaitingPicture[];
  /** A `conflict` item: whether the branch is one a chat may push to (not a fork, ours). */
  can_fix?: boolean;
  /** A `conflict` item: when Fix conflicts was last sent for this head (epoch seconds). */
  fix_sent_at?: number | null;
  /** The ids of the replaced cards this card now carries. */
  replaces?: string[];
  /** A look card's bound pull request as the server read it: {repo, number, sha, title}. */
  merge_pr?: unknown;
  /** A merge wait's pull request facts as the server read them (`prstep:` items); else null. */
  pr?: unknown;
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
}

export { AE_WAITING_QUERY_KEY };
/** The dock's own cadence for its pull request cards (AE_PR_POLL_MS); never faster. */
export const AE_WAITING_POLL_MS = 30_000;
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
const PREFIXES = ["step:", "prstep:", "merge:", "conflict:", "stopped:"];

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
 * `run`; never a step, a merge or a stopped chat), newest first: the newest is the card shown
 * in full.
 */
export function aeChatQuestions(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): AeWaitingItem[] {
  if (!items || !sessionId) return [];
  return items
    .filter(
      (item) =>
        aeWaitingIsOwn(item, sessionId, family) &&
        CARD_KINDS.has(item.kind) &&
        aeWaitingIsCard(item),
    )
    .sort((a, b) => b.asked_at - a.asked_at);
}

/**
 * The waits on the user that can be answered now and that no open question card covers: a
 * step whose card is listed shows as that card, so it is left out here. So is a wait on a
 * pull request's merge: the merge ends it, never a Done.
 */
export function aeMovesWithoutCard(
  view: AeProgressView | null | undefined,
  questions: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): AeProgressCheckpoint[] {
  if (!view?.plan) return [];
  return aeYourMoves(view).filter(
    (step) => !onMerge(step) && !coveredBy(questions, sessionId, step, family),
  );
}

/** A listed card covers its step, and so does its card answered in this tab (hidden, not gone). */
function coveredBy(
  questions: readonly AeWaitingItem[],
  sessionId: string | null | undefined,
  step: AeProgressCheckpoint,
  family?: ReadonlySet<string>,
): boolean {
  if (step.cardId && aeAnsweredHidden(step.cardId)) return true;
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
 * The track's "N on you": the open questions this chat lists plus the server's reachable steps on the
 * user less those a listed question covers, so a step and its card count once.
 */
export function aeOnYouCount(
  view: AeProgressView | null | undefined,
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  family?: ReadonlySet<string>,
): number {
  const questions = aeChatQuestions(items, sessionId, family);
  if (!view?.plan) return questions.length;
  const covered = aeYourMoves(view).filter((step) =>
    coveredBy(questions, sessionId, step, family),
  ).length;
  return questions.length + Math.max(0, view.plan.onYou - covered);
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
  const at = text.indexOf("? ");
  if (at < 0) return { question: text, detail: "" };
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

export async function fetchAeWaiting(): Promise<AeWaitingList> {
  // `conflicts=1`: this page draws the conflict kind (an older page would draw it as a question).
  const res = await authenticatedFetch("/v1/ae/cards/waiting?conflicts=1", { method: "GET" });
  if (!res.ok) throw new Error(`Could not read what waits on you (${res.status})`);
  const body = (await readJson(res)) as Partial<AeWaitingList> | null;
  const items = Array.isArray(body?.items) ? body.items : [];
  return {
    items,
    counts: body?.counts ?? {},
    total: typeof body?.total === "number" ? body.total : items.length,
    degraded: Array.isArray(body?.degraded) ? body.degraded : [],
    replaced: Array.isArray(body?.replaced) ? body.replaced : [],
  };
}

/** Open question cards by chat id: real cards of kind `decide`, `task` or `look`. */
export function aeOpenCardCounts(items: readonly AeWaitingItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.session_id || !CARD_KINDS.has(item.kind) || !aeWaitingIsCard(item)) continue;
    counts.set(item.session_id, (counts.get(item.session_id) ?? 0) + 1);
  }
  return counts;
}

const NO_CARDS: ReadonlyMap<string, number> = new Map();
// One count per read of the list, however many sidebar rows ask.
// Keyed on the shown items, so a card answered in this tab drops out of the count at once.
const countsByList = new WeakMap<readonly AeWaitingItem[], Map<string, number>>();

function countsOf(list: AeWaitingList | undefined): ReadonlyMap<string, number> {
  if (!list) return NO_CARDS;
  const shown = aeShownItems(list.items, list.degraded.length === 0);
  let counts = countsByList.get(shown);
  if (!counts) {
    counts = aeOpenCardCounts(shown);
    countsByList.set(shown, counts);
  }
  return counts;
}

// The one poller (the sidebar's session list): the dock's cadence, paused while the tab is hidden.
const WAITING_POLL = {
  queryKey: AE_WAITING_QUERY_KEY,
  queryFn: fetchAeWaiting,
  refetchInterval: AE_WAITING_POLL_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  staleTime: 10_000,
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
  useAeAnsweredHere();
  return countsOf(useQuery(poll ? WAITING_POLL : WAITING_CACHE).data);
}

/** One chat's open question cards, from the same shared list. */
export function useAeOpenCards(sessionId: string): number {
  const answered = useAeAnsweredHere();
  return (
    useQuery({
      ...WAITING_CACHE,
      // The answered version keys the select, so a hide here re-runs it.
      select: (list) => (answered >= 0 ? (countsOf(list).get(sessionId) ?? 0) : 0),
    }).data ?? 0
  );
}

/**
 * The list's items less the cards answered in this tab: what the dock, the track and the inbox
 * draw. The queued-answer chip reads the whole list, since it names the card it answers.
 */
export function useAeWaitingShown(): readonly AeWaitingItem[] | undefined {
  useAeAnsweredHere();
  const list = useAeWaitingList().data;
  return list ? aeShownItems(list.items, list.degraded.length === 0) : undefined;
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
    const counts = countsOf(queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY));
    for (const id of ids) if (counts.has(id)) return true;
    return false;
  };
  const invalidate = () => {
    last = Date.now();
    void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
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
 * The open question card of a chat whose turn just ended, for its notification: the first in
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
          aeWaitingIsCard(item) && item.session_id === sessionId && item.asked_at * 1000 >= sinceMs,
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
