// Composer text that is one open card's choice answers that card (omnigent-ae, 2026-12-10).
// A per-tab stand-in, kept in this one hook so it can go once the server records answers itself.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { aeShownItems } from "@/lib/aeAnsweredHere";
import { AE_WAITING_QUERY_KEY, type AeWaitingList } from "@/lib/aeWaitingCards";
import { aeAnswerItem, aeComposerAnswer } from "@/lib/aeWaitingInbox";

/**
 * Returns a send hook: true when `text` (no files) equals, trimmed and case-insensitive, one
 * choice of exactly one open card in `sessionId`'s chat, in which case that card is answered
 * (hidden at once, its line queued with the card's marker) and the plain send must not run.
 */
export function useAeComposerAnswer(sessionId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useCallback(
    (text: string, files?: readonly File[]): boolean => {
      if (files && files.length > 0) return false;
      const list = queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY);
      const shown = list ? aeShownItems(list.items, list.degraded.length === 0) : undefined;
      const hit = aeComposerAnswer(text, shown, sessionId);
      if (!hit) return false;
      try {
        aeAnswerItem(hit.item, hit.choice);
        return true;
      } catch {
        return false;
      }
    },
    [queryClient, sessionId],
  );
}
