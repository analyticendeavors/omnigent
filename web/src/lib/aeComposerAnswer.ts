// Composer text that is one open card's choice, or that carries one open card's marker, answers
// that card (omnigent-ae, 2026-12-10, 2026-12-23).
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useRef } from "react";
import { AE_WAITING_QUERY_KEY, type AeWaitingList } from "@/lib/aeWaitingCards";
import { aeAnswerItem, aeComposerAnswer } from "@/lib/aeWaitingInbox";
import { aeBindWaitingClient } from "@/lib/aeServerQueue";
import { aeComposerInsert } from "@/lib/aeComposerInsert";

/**
 * Returns a send hook: true when `text` (no files) equals, trimmed and case-insensitive, one
 * choice of exactly one open card in `sessionId`'s chat, or carries one card's marker (a pasted
 * vote line), in which case that card is answered
 * (recorded on the server, queued in the list) and the plain send must not run.
 */
export function useAeComposerAnswer(sessionId: string | null | undefined) {
  const queryClient = useQueryClient();
  aeBindWaitingClient(queryClient);
  const shownChat = useRef<string | null>(null);
  useLayoutEffect(() => {
    shownChat.current = sessionId ?? null;
    return () => void (shownChat.current = null);
  }, [sessionId]);
  return useCallback(
    (text: string, files?: readonly File[]): boolean => {
      if (files && files.length > 0) return false;
      const list = queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY);
      const shown = list?.items;
      const hit = aeComposerAnswer(text, shown, sessionId);
      if (!hit) return false;
      try {
        // Refused: the typed words go back in the box, not lost behind a toast. With another
        // chat's box on screen by then, the toast offers to send them to their own chat.
        aeAnswerItem(hit.item, hit.choice, () => {
          if (shownChat.current !== (sessionId ?? null)) return false;
          aeComposerInsert(text);
          return true;
        });
        return true;
      } catch {
        return false;
      }
    },
    [queryClient, sessionId],
  );
}
