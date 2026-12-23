// The one rule for a waiting list item that is listed and on no one (omnigent-ae, 2026-12-22), kept
// apart from aeWaitingCards so the modules that one imports can read it too.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";

/** Whether a listed item waits on the owner; no count or "your move" surface holds the others. */
export const aeWaitsOnOwner = (
  item: Pick<
    AeWaitingItem,
    "merging" | "getting_ready" | "fixing" | "with_chat" | "answered_pending"
  >,
): boolean =>
  !item.merging && !item.getting_ready && !item.fixing && !item.with_chat && !item.answered_pending;
