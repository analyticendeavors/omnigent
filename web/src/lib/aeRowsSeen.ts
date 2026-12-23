// The live stream's word on a chat row beats a list read that began before it (omnigent-ae,
// 2026-12-23). A read of the chat list takes seconds on a busy box. A live update could unblock a
// chat while the read ran, then the read landed and put the old status back. The server had sent
// that update already, so the row's icon stayed wrong until the window was reloaded.

import type { QueryCacheNotifyEvent, QueryClient } from "@tanstack/react-query";
import type { Conversation } from "@/hooks/useConversations";
import {
  type ConversationsInfiniteData,
  type SessionListWireItem,
  filtersFromConversationQueryKey,
  mergeItemsIntoPages,
  nullsToUndefined,
  PINNED_LABEL_KEY,
  PROJECT_FOLDER_FILTERS,
  removeIdsFromPages,
} from "@/lib/sessionListCache";

/** Longer than any list read takes: an older row can no longer correct one. */
const KEEP_MS = 120_000;

interface Hooks {
  activeId: () => string | undefined;
  /** A chat being deleted here: its row stays out. */
  deleting: (id: string) => boolean;
  /** A chat being archived here: a live row from before that must not bring it back. */
  archiving: (id: string) => boolean;
  now?: () => number;
}

/**
 * Remembers what live frames said, and applies it again to a chat list whose read began earlier.
 * It never asks for a refetch: on a busy box every read would then start the next one.
 */
export function aeRowsSeen(
  queryClient: QueryClient,
  { activeId, deleting, archiving, now = Date.now }: Hooks,
) {
  const seen = new Map<string, { item: SessionListWireItem; at: number }>();
  /** Chats the live stream said are gone, and when. */
  const gone = new Map<string, number>();
  const started = new Map<string, number>();

  const since = (startedMs: number) => {
    const rows = new Map<string, SessionListWireItem>();
    for (const [id, { item, at }] of seen) {
      if (at < startedMs || deleting(id)) continue;
      rows.set(id, archiving(id) ? { ...item, archived: true } : item);
    }
    return rows;
  };

  const landed = (key: readonly unknown[], startedMs: number) => {
    const rows = since(startedMs);
    const left = new Set([...gone].flatMap(([id, at]) => (at < startedMs ? [] : [id])));
    if (rows.size === 0 && left.size === 0) return;
    if (key[0] === "pinned-conversations") {
      queryClient.setQueryData<{ conversations: Conversation[] }>(key, (old) => {
        if (!old?.conversations.some((row) => rows.has(row.id) || left.has(row.id))) return old;
        const conversations = old.conversations
          .filter((row) => !left.has(row.id))
          .map((row) => {
            const item = rows.get(row.id);
            if (!item) return row;
            // The pinned list itself is the word on what is pinned, and where.
            const labels = {
              ...(item.labels ?? row.labels),
              [PINNED_LABEL_KEY]: row.labels[PINNED_LABEL_KEY],
            };
            return { ...row, ...item, labels };
          })
          .filter((row) => !row.archived);
        return { ...old, conversations };
      });
      return;
    }
    const filters =
      key[0] === "conversations" ? filtersFromConversationQueryKey(key) : PROJECT_FOLDER_FILTERS;
    const data = queryClient.getQueryData<ConversationsInfiniteData>(key);
    const kept = left.size > 0 ? removeIdsFromPages(data, left).data : data;
    const next = mergeItemsIntoPages(kept, rows, filters, activeId()).data;
    if (next !== data) queryClient.setQueryData(key, next);
  };

  return {
    /** A live frame's rows. */
    note(items: readonly SessionListWireItem[]): void {
      const at = now();
      for (const [id, one] of seen) if (at - one.at > KEEP_MS) seen.delete(id);
      for (const item of items) {
        seen.set(item.id, { item: nullsToUndefined(item), at });
        gone.delete(item.id);
      }
    },
    /** Chats the live stream says are gone. */
    forget(ids: readonly string[]): void {
      const at = now();
      for (const [id, was] of gone) if (at - was > KEEP_MS) gone.delete(id);
      for (const id of ids) {
        seen.delete(id);
        gone.set(id, at);
      }
    },
    /** Every query cache event: keeps when each list read began, and corrects it as it lands. */
    onCacheEvent(event: QueryCacheNotifyEvent): void {
      const { query } = event;
      const key = query.queryKey;
      const list =
        (key[0] === "conversations" && key[4] !== "archived") ||
        key[0] === "project-sessions" ||
        key[0] === "pinned-conversations";
      if (!list) return;
      if (event.type === "removed") started.delete(query.queryHash);
      if (event.type !== "updated") return;
      if (event.action.type === "fetch") started.set(query.queryHash, now());
      // `manual` is a cache write of this page, not a read.
      if (event.action.type !== "success" || event.action.manual) return;
      // A read from before this began to listen is older than every row seen.
      landed(key, started.get(query.queryHash) ?? 0);
      started.delete(query.queryHash);
    },
  };
}
