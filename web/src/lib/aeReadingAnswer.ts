// What an answered question says until the list drops it (omnigent-ae, 2026-12-23).

import { aeActionInFlight } from "@/lib/aeQueuedActions";
import {
  type AeQueuedLike,
  aeOrdinal,
  aeQueuedPosition,
  aeQueuedRetry,
} from "@/lib/aeWaitingActions";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

export const AE_READING_ANSWER = "Reading your answer";

/**
 * The words for an item whose answer is given: waiting in the chat's own queue, or on its way to
 * the chat. Null while it is open, and for an answer that did not send (its line shows Retry).
 */
export function aeReadingNote(item: AeWaitingItem, queued: readonly AeQueuedLike[]): string | null {
  const at = aeQueuedPosition(item, queued);
  if (at) return `Answered, in your queue (${aeOrdinal(at)})`;
  if (aeQueuedRetry(item, queued)) return null;
  return item.answered_pending || aeActionInFlight(item.id)?.kind === "answer"
    ? AE_READING_ANSWER
    : null;
}
