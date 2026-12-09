// Everything that waits on the owner, one list (omnigent-ae, 2026-12-09): `GET /v1/ae/cards/waiting`
// answers question cards (`ask_later`), the progress steps on the owner, pull requests ready to
// merge and stopped chats. A turn-end notification says the chat's card. A step, a merge or a
// stopped chat carries a prefixed id; only the rest are question cards.

import type { QueryClient } from "@tanstack/react-query";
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

const CARD_ORDER: Record<string, number> = { decide: 0, task: 1, look: 2 };
const PREFIXES = ["step:", "merge:", "stopped:"];

/** A question card, not a step, a merge or a stopped chat. */
export function aeWaitingIsCard(item: Pick<AeWaitingItem, "id">): boolean {
  return !PREFIXES.some((prefix) => item.id.startsWith(prefix));
}

/**
 * Question cards first, `decide` then `task` then `look`, oldest first
 * inside a kind; every other item keeps the server's order after them.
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
