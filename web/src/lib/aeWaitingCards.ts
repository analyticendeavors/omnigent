// Everything that waits on the owner, one list for the "wait on you" strip in every chat
// (omnigent-ae, 2026-12-09). `GET /v1/ae/cards/waiting` answers question cards (`ask_later`),
// the progress steps on the owner, pull requests ready to merge and stopped chats; a question
// card is answered in place through `POST /v1/ae/cards/{id}/answer`, which posts the answer
// into the asking chat. Only real cards are answered here: a step, a merge or a stopped chat
// carries a prefixed id and is opened, merged or jumped to instead.

import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { fetchFileContent, fileContentToBlob } from "@/hooks/useFileContent";
import { acquireChatImage, type ChatImageResult } from "@/lib/aeChatImageCache";
import { authenticatedFetch } from "@/lib/identity";

export type AeWaitingKind = "decide" | "task" | "look" | "merge" | "stopped";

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
}

export interface AeWaitingList {
  items: AeWaitingItem[];
  counts: Partial<Record<AeWaitingKind, number>>;
  total: number;
  /** Sources that could not be read in full. */
  degraded: string[];
}

export const AE_WAITING_QUERY_KEY = ["ae", "cards-waiting"] as const;
/** The dock's own cadence for its pull request cards (AE_PR_POLL_MS); never faster. */
export const AE_WAITING_POLL_MS = 30_000;
/** A notification's body is cut here, like the approval toast's line. */
export const AE_WAITING_NOTIFY_CHARS = 120;
/** Names shown on the closed strip before "+K". */
export const AE_STRIP_NAMES = 3;
/** Longest name in the closed strip, so several items fit on one line. */
export const AE_STRIP_NAME_CHARS = 28;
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
  merge: "MERGE",
  stopped: "STOPPED",
};

const CARD_ORDER: Record<string, number> = { decide: 0, task: 1, look: 2 };
const PREFIXES = ["step:", "merge:", "stopped:"];

/** A question card (answerable here), not a step, a merge or a stopped chat. */
export function aeWaitingIsCard(item: Pick<AeWaitingItem, "id">): boolean {
  return !PREFIXES.some((prefix) => item.id.startsWith(prefix));
}

export function aeWaitingKindLabel(kind: string): string {
  return AE_WAITING_KIND_LABEL[kind as AeWaitingKind] ?? kind.toUpperCase();
}

/**
 * The panel's order: question cards first, `decide` then `task` then `look`, oldest first
 * inside a kind (the oldest question is the one opened in full); every other item keeps the
 * server's order after them.
 */
export function aeWaitingOrder(items: readonly AeWaitingItem[]): AeWaitingItem[] {
  const cards = items
    .filter(aeWaitingIsCard)
    .sort(
      (a, b) =>
        (CARD_ORDER[a.kind] ?? 3) - (CARD_ORDER[b.kind] ?? 3) ||
        (a.asked_at || Infinity) - (b.asked_at || Infinity),
    );
  return [...cards, ...items.filter((item) => !aeWaitingIsCard(item))];
}

/** The closed strip's line: the first names, then "+K" for the rest. */
export function aeStripNames(items: readonly AeWaitingItem[], total = items.length): string {
  const names = items.slice(0, AE_STRIP_NAMES).map((item) => aeStripName(aeWaitingTitle(item)));
  const more = total - names.length;
  return [...names, ...(more > 0 ? [`+${more}`] : [])].join(" · ");
}

function aeStripName(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= AE_STRIP_NAME_CHARS) return clean;
  return `${clean.slice(0, AE_STRIP_NAME_CHARS).trimEnd()}…`;
}

/** `owner/repo` and the number of a merge item (`merge:owner/repo#12`), else null. */
export function aeWaitingPr(
  item: Pick<AeWaitingItem, "id">,
): { repo: string; number: number } | null {
  const match = /^merge:([^#]+)#([1-9][0-9]*)$/.exec(item.id);
  return match ? { repo: match[1].toLowerCase(), number: Number(match[2]) } : null;
}

/** A row's title: "PR 627: <title>" for a merge, else the item's text. */
export function aeWaitingTitle(item: AeWaitingItem): string {
  const pr = aeWaitingPr(item);
  return pr ? `PR ${pr.number}: ${item.text}` : item.text;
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

/** "3 h", "6 d": how long a pull request has been ready. */
export function aeWaitingAge(askedAt: number, nowMs = Date.now()): string {
  if (!askedAt) return "";
  const hours = Math.max(0, (nowMs / 1000 - askedAt) / 3600);
  return hours < 24 ? `${Math.max(1, Math.round(hours))} h` : `${Math.floor(hours / 24)} d`;
}

/** A row's second line: "chat title · time", or "repo · green · age" for a merge. */
export function aeWaitingSub(item: AeWaitingItem, nowMs = Date.now(), locale?: string): string {
  const pr = aeWaitingPr(item);
  if (pr) {
    return [pr.repo.split("/").pop(), "green", aeWaitingAge(item.asked_at, nowMs)]
      .filter(Boolean)
      .join(" · ");
  }
  return [item.session_title, aeWaitingWhen(item.asked_at, nowMs, locale)]
    .filter(Boolean)
    .join(" · ");
}

/** A picture's caption: its file name without the extension. */
export function aeWaitingPictureName(path: string): string {
  const base = path.split("/").pop() ?? path;
  const name = base.replace(/\.[^.]+$/, "");
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : base;
}

/** The waiting item a timeline step names: its card, or the step itself. */
export function aeWaitingForStep(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
  step: { id: string; cardId?: string | null },
): AeWaitingItem | null {
  if (!items || !sessionId) return null;
  return (
    items.find(
      (item) =>
        item.session_id === sessionId &&
        ((step.cardId && item.id === step.cardId) || item.id === `step:${sessionId}:${step.id}`),
    ) ?? null
  );
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchAeWaiting(): Promise<AeWaitingList> {
  const res = await authenticatedFetch("/v1/ae/cards/waiting", { method: "GET" });
  if (!res.ok) throw new Error(`Could not read what waits on you (${res.status})`);
  const body = (await readJson(res)) as Partial<AeWaitingList> | null;
  const items = Array.isArray(body?.items) ? body.items : [];
  return {
    items,
    counts: body?.counts ?? {},
    total: typeof body?.total === "number" ? body.total : items.length,
    degraded: Array.isArray(body?.degraded) ? body.degraded : [],
  };
}

/** Why an answer did not post: 409 is "already answered", 404 "gone". */
export class AeCardAnswerError extends Error {
  readonly status: number;
  /** True only when the card itself was already answered or closed. */
  readonly answered: boolean;

  constructor(status: number, message: string, answered = false) {
    super(message);
    this.status = status;
    this.answered = answered;
  }
}

// `answer_card` answers 409 for a settled card with these words, and for an archived or parked
// chat with its own sentence (nothing posted), whose agent-facing tail is dropped here.
const SETTLED_409 = "already answered or closed";
const AGENT_TAIL = / Tell the user\b.*$/s;

export async function answerAeCard(cardId: string, answer: string): Promise<void> {
  const res = await authenticatedFetch(`/v1/ae/cards/${encodeURIComponent(cardId)}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
  });
  if (res.ok) return;
  const body = (await readJson(res)) as { error?: { message?: string }; detail?: unknown } | null;
  const said = body?.error?.message ?? (typeof body?.detail === "string" ? body.detail : null);
  if (res.status === 409 && (!said || said.includes(SETTLED_409))) {
    throw new AeCardAnswerError(409, "Already answered", true);
  }
  throw new AeCardAnswerError(
    res.status,
    res.status === 404
      ? "This question is gone"
      : (said?.replace(AGENT_TAIL, "") ?? `Could not post the answer (${res.status}); try again.`),
  );
}

// Answers in flight, by card id: one post per card however often its card view remounts.
const answering = new Set<string>();

/** True while an answer to this card is out. */
export function aeCardAnswerPending(cardId: string): boolean {
  return answering.has(cardId);
}

/**
 * Post an answer unless one to the same card is already out; null when skipped. The guard is
 * module wide, so closing and reopening the panel or switching cards cannot post twice.
 */
export function answerAeCardOnce(cardId: string, answer: string): Promise<void> | null {
  if (answering.has(cardId)) return null;
  answering.add(cardId);
  return answerAeCard(cardId, answer).finally(() => answering.delete(cardId));
}

/** The list, refreshed on the dock's cadence while the tab is visible. */
export function useAeWaitingList(enabled = true) {
  return useQuery({
    queryKey: AE_WAITING_QUERY_KEY,
    queryFn: fetchAeWaiting,
    enabled,
    refetchInterval: AE_WAITING_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
    retry: false,
  });
}

/**
 * The open question card of a chat whose turn just ended, for its notification: the first in
 * the panel's order, asked at or after `sinceMs` (when the chat last started running), so an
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

// Open an item in the strip's panel from elsewhere on the page (the timeline's Your move rows).
// `null` says only that the panel opened, so the dock folds its tray out of the panel's way.
type Listener = (itemId: string | null) => void;
const listeners = new Set<Listener>();

export function aeOpenWaitingItem(itemId: string | null): void {
  for (const listener of [...listeners]) listener(itemId);
}

/** Run `onOpen` for each request while the caller is mounted. */
export function useAeOpenWaitingItem(onOpen: Listener): void {
  const latest = useRef(onOpen);
  latest.current = onOpen;
  useEffect(() => {
    const listener: Listener = (id) => latest.current(id);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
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
