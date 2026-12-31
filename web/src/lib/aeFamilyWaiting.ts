// Whose waits a chat's pane lists besides its own (omnigent-ae, 2026-12-10): the family chats
// it started (`aeChildChatsOf`, the rail's "Child chats"), never any other chat's.

import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { type Conversation, useConversations } from "@/hooks/useConversations";
import { subscribeToQueryKeys } from "@/lib/aeQueryCacheSubscribe";
import { aeChildChatsOf } from "@/lib/aeRailChildChats";
import { ApiError, getSessionSlim } from "@/lib/sessionsApi";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

export const AE_NO_FAMILY: ReadonlySet<string> = new Set();

const LIST_KEY = ["conversations"] as const;
// Chats read one by one, because no list page held them.
const ONE_KEY = ["ae", "family-chat"] as const;

interface CachedList {
  pages?: { data?: Conversation[] }[];
}

/** Every chat row in any cached conversation list: the sidebar's, the rail's, a folder's. */
function listedRows(queryClient: ReturnType<typeof useQueryClient>): Conversation[] {
  return queryClient
    .getQueriesData<CachedList>({ queryKey: LIST_KEY })
    .flatMap(([, list]) => list?.pages?.flatMap((page) => page.data ?? []) ?? []);
}

/**
 * The listed rows, and the chats read on their own that no list holds. Those reads are never
 * refreshed, so a list's row replaces one: it may say the chat is archived, or another owner's.
 */
function cachedRows(queryClient: ReturnType<typeof useQueryClient>): Conversation[] {
  const listed = listedRows(queryClient);
  const known = new Set(listed.map((row) => row.id));
  const one = queryClient
    .getQueriesData<Conversation | null>({ queryKey: ONE_KEY })
    .flatMap(([, row]) => (row && !known.has(row.id) ? [row] : []));
  return [...listed, ...one];
}

/** One chat's id, labels and archived flag; null for one that is gone or not the user's to read. */
async function readOne(id: string): Promise<Conversation | null> {
  try {
    const { labels, archived } = await getSessionSlim(id);
    return { id, labels: labels ?? {}, archived } as Conversation;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

/** The ids of the chats `sessionId` started (`useAeRelatedIds`). */
export function useAeFamilyChildIds(
  sessionId: string | null | undefined,
  items: readonly AeWaitingItem[] | undefined,
): ReadonlySet<string> {
  return useAeRelatedIds(sessionId, items, aeChildChatsOf);
}

/**
 * The ids of the chats `pick` relates to `sessionId`. The sidebar keeps its own lists current; the
 * rail's list is read here too (the rail may be closed, and a phone has none). A waiting chat
 * no list page holds (an older one, or one started a moment ago) is read on its own, once.
 * Empty without a `sessionId`, which is how the master chat opts out.
 */
export function useAeRelatedIds(
  sessionId: string | null | undefined,
  items: readonly AeWaitingItem[] | undefined,
  pick: (rows: readonly Conversation[], sessionId: string) => readonly Conversation[],
): ReadonlySet<string> {
  const queryClient = useQueryClient();
  const others = sessionId
    ? [
        ...new Set(
          (items ?? []).flatMap((item) =>
            item.session_id && item.session_id !== sessionId ? [item.session_id] : [],
          ),
        ),
      ]
        .sort()
        .join(",")
    : "";
  // The list first: one read that settles most ids.
  const { isFetched } = useConversations("", false, { enabled: others !== "" });
  const listed = new Set(isFetched ? listedRows(queryClient).map((row) => row.id) : []);
  useQueries({
    queries: (others && isFetched ? others.split(",") : [])
      .filter((id) => !listed.has(id))
      .map((id) => ({
        queryKey: [...ONE_KEY, id],
        queryFn: () => readOne(id),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        retry: false,
      })),
  });
  // Only these keys: every render of the message box fires dozens of cache events, and waking on
  // each one rescans the whole cache, so typing slowed as the cache grew (2026-12-30).
  const subscribe = useCallback(
    (changed: () => void) => subscribeToQueryKeys(queryClient, [LIST_KEY, ONE_KEY], changed),
    [queryClient],
  );
  // A string, so the snapshot compares by value.
  const ids = useSyncExternalStore(subscribe, () =>
    sessionId
      ? [...new Set(pick(cachedRows(queryClient), sessionId).map((row) => row.id))].sort().join(",")
      : "",
  );
  return ids ? new Set(ids.split(",")) : AE_NO_FAMILY;
}
