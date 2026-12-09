// Everything that waits on the owner, one list (omnigent-ae, 2026-12-09): `GET /v1/ae/cards/waiting`
// answers question cards (`ask_later`), the progress steps on the owner, pull requests ready to
// merge and stopped chats. The sidebar marks a chat with an open question card from it, and a
// turn-end notification says the chat's card. A step, a merge or a stopped chat carries a
// prefixed id; only the rest are question cards.

import { type QueryClient, useQuery } from "@tanstack/react-query";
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

const CARD_KINDS: ReadonlySet<string> = new Set(["decide", "task", "look"]);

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
const countsByList = new WeakMap<AeWaitingList, Map<string, number>>();

function countsOf(list: AeWaitingList | undefined): ReadonlyMap<string, number> {
  if (!list) return NO_CARDS;
  let counts = countsByList.get(list);
  if (!counts) {
    counts = aeOpenCardCounts(list.items);
    countsByList.set(list, counts);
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
  return countsOf(useQuery(poll ? WAITING_POLL : WAITING_CACHE).data);
}

/** One chat's open question cards, from the same shared list. */
export function useAeOpenCards(sessionId: string): number {
  return (
    useQuery({ ...WAITING_CACHE, select: (list) => countsOf(list).get(sessionId) ?? 0 }).data ?? 0
  );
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
