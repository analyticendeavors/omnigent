// The server's count of chats at work (`slots_used` on `GET /v1/ae/capacity`),
// asked again when a chat enters or leaves that count in the conversation list
// (at most once in 5 seconds), every minute, and never while the page is hidden.
// `useAeSlotCount` and the app badge read the cached answer and fall back to the
// browser's own count until there is one; a failed refetch keeps the last one.

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { aeCachedConversationRows } from "@/lib/aeBadgeScope";
import { aeStatusOf, isAeSlot } from "@/lib/aeLabels";
import { aeSetRestingIds } from "@/lib/aeResting";
import { AE_MASTER_CHAT_QUERY_KEY, readAeMasterChatId } from "@/lib/aeMasterChat";
import { subscribeToQueryKeys } from "@/lib/aeQueryCacheSubscribe";
import {
  AE_HELPERS_COUNT_QUERY_KEY,
  AE_SLOT_LIMIT_QUERY_KEY,
  AE_SLOTS_USED_QUERY_KEY,
  fetchAeSlotRules,
} from "@/lib/aeSlotLimit";

const DEBOUNCE_MS = 1_000;
const MIN_GAP_MS = 5_000;
const EVERY_MS = 60_000;

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

const isVisible = () => document.visibilityState !== "hidden";

/** The rows that could count, and whether each does: a change here is worth asking about. */
function countSignature(queryClient: QueryClient): string {
  const masterId = readAeMasterChatId(queryClient);
  const parts = new Set<string>();
  for (const row of aeCachedConversationRows(queryClient)) {
    if (aeStatusOf(row.labels) !== "working") continue;
    parts.add(`${row.id} ${row.labels?.["ae.orch"] ?? ""} ${isAeSlot(row, masterId)}`);
  }
  return [...parts].sort().join("\n");
}

/** Fetches and refreshes the server's count. Mounted by the sidebar's Dashboard row. */
export function useAeServerSlots(): void {
  const queryClient = useQueryClient();
  const visible = useSyncExternalStore(subscribeVisibility, isVisible, isVisible);
  useQuery({
    queryKey: AE_SLOTS_USED_QUERY_KEY,
    queryFn: async () => {
      const rules = await fetchAeSlotRules();
      queryClient.setQueryData(AE_SLOT_LIMIT_QUERY_KEY, rules.limit);
      queryClient.setQueryData(AE_HELPERS_COUNT_QUERY_KEY, rules.helpersCount);
      aeSetRestingIds(rules.restingIds);
      if (rules.slotsUsed === null) throw new Error("GET /v1/ae/capacity carried no slot count");
      return rules.slotsUsed;
    },
    enabled: visible,
    refetchInterval: EVERY_MS,
    refetchIntervalInBackground: false,
    staleTime: MIN_GAP_MS,
    retry: false,
  });
  useEffect(() => {
    if (!visible) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seen = countSignature(queryClient);
    const unsubscribe = subscribeToQueryKeys(
      queryClient,
      [["conversations"], AE_MASTER_CHAT_QUERY_KEY],
      () => {
        const next = countSignature(queryClient);
        if (next === seen) return;
        seen = next;
        if (timer !== undefined) return;
        const state = queryClient.getQueryState(AE_SLOTS_USED_QUERY_KEY);
        const last = Math.max(state?.dataUpdatedAt ?? 0, state?.errorUpdatedAt ?? 0);
        timer = setTimeout(
          () => {
            timer = undefined;
            void queryClient.invalidateQueries({ queryKey: AE_SLOTS_USED_QUERY_KEY });
          },
          Math.max(DEBOUNCE_MS, last + MIN_GAP_MS - Date.now()),
        );
      },
    );
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [queryClient, visible]);
}
