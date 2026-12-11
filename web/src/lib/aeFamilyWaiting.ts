// Whose waits a chat's pane lists besides its own (omnigent-ae, 2026-12-10): the family chats
// it started (`aeChildChatsOf`, the rail's "Child chats"), never any other chat's.

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { type Conversation, useConversations } from "@/hooks/useConversations";
import { aeChildChatsOf } from "@/lib/aeRailChildChats";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

export const AE_NO_FAMILY: ReadonlySet<string> = new Set();

interface CachedList {
  pages?: { data?: Conversation[] }[];
}

/** Every chat row in any cached conversation list: the sidebar's, the rail's, a folder's. */
function cachedRows(queryClient: ReturnType<typeof useQueryClient>): Conversation[] {
  return queryClient
    .getQueriesData<CachedList>({ queryKey: ["conversations"] })
    .flatMap(([, list]) => list?.pages?.flatMap((page) => page.data ?? []) ?? []);
}

/**
 * The ids of the chats `sessionId` started. The sidebar keeps its own lists current; the
 * rail's list is read here too (the rail may be closed, and a phone has none), and read again
 * when a wait names a chat no list holds yet, such as a child started a moment ago. Empty
 * without a `sessionId`, which is how the master chat opts out.
 */
export function useAeFamilyChildIds(
  sessionId: string | null | undefined,
  items: readonly AeWaitingItem[] | undefined,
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
  const { data, refetch } = useConversations("", false, { enabled: others !== "" });
  const read = data !== undefined;
  useEffect(() => {
    if (!others || !read) return;
    const known = new Set(cachedRows(queryClient).map((row) => row.id));
    if (others.split(",").some((id) => !known.has(id))) void refetch({ cancelRefetch: false });
  }, [others, read, queryClient, refetch]);
  const subscribe = useCallback(
    (changed: () => void) => queryClient.getQueryCache().subscribe(changed),
    [queryClient],
  );
  // A string, so the snapshot compares by value.
  const ids = useSyncExternalStore(subscribe, () =>
    sessionId
      ? [...new Set(aeChildChatsOf(cachedRows(queryClient), sessionId).map((row) => row.id))]
          .sort()
          .join(",")
      : "",
  );
  return ids ? new Set(ids.split(",")) : AE_NO_FAMILY;
}
