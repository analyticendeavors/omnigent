// Paints a chat's new `ae.status` onto the cached session rows, for every control that sets one:
// the Status menu, the Triage drag and the rabbit hole card's Park it.

import type { QueryClient } from "@tanstack/react-query";
import type { Conversation } from "@/hooks/useConversations";
import { AE_STATUS_KEY, type AeStatus } from "@/lib/aeLabels";
import type { ConversationsInfiniteData } from "@/lib/sessionListCache";

type Row = Pick<Conversation, "id" | "labels">;

function withStatus<T extends Row>(row: T, status: AeStatus | null): T {
  const { [AE_STATUS_KEY]: _old, ...rest } = row.labels ?? {};
  return { ...row, labels: status ? { ...rest, [AE_STATUS_KEY]: status } : rest };
}

function overlayPages(
  data: ConversationsInfiniteData | undefined,
  id: string,
  status: AeStatus | null,
): ConversationsInfiniteData | undefined {
  if (!data || !data.pages.some((page) => page.data.some((row) => row.id === id))) return data;
  return {
    ...data,
    pages: data.pages.map((page) =>
      page.data.some((row) => row.id === id)
        ? { ...page, data: page.data.map((row) => (row.id === id ? withStatus(row, status) : row)) }
        : page,
    ),
  };
}

/**
 * Paint the new status onto every cached copy of the row (the flat lists, the
 * project folders, the pinned list, the pinned-row backfill), in place rather
 * than by refetch: upstream's pin and archive overlays explain why, since the
 * list route can lag a PATCH and an immediate refetch bounces the row back.
 * The server's push converges it afterwards.
 */
export function overlayAeStatusIntoCaches(
  queryClient: QueryClient,
  id: string,
  status: AeStatus | null,
): void {
  for (const queryKey of [["conversations"], ["project-sessions"]]) {
    for (const [key, data] of queryClient.getQueriesData<ConversationsInfiniteData>({
      queryKey,
    })) {
      const next = overlayPages(data, id, status);
      if (next !== data) queryClient.setQueryData(key, next);
    }
  }
  // `PINNED_CONVERSATIONS_KEY` in useConversations, spelled out so the sidebar
  // suites that mock that module need not stub one more export.
  queryClient.setQueryData<{ conversations: Conversation[] } | undefined>(
    ["pinned-conversations"],
    (old) =>
      old && old.conversations.some((row) => row.id === id)
        ? {
            ...old,
            conversations: old.conversations.map((row) =>
              row.id === id ? withStatus(row, status) : row,
            ),
          }
        : old,
  );
  queryClient.setQueryData<Conversation | null | undefined>(["conversation-backfill", id], (old) =>
    old ? withStatus(old, status) : old,
  );
}
