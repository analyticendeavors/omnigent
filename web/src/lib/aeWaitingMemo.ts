// What this tab holds of the waiting list between reads: the last tag and list, and the acts on
// their way to the server. Module state, in a file no test mocks, so the test setup clears it
// before each test; every sign-out reloads the page, which clears it there.
import type { AeWaitingList } from "@/lib/aeWaitingCards";

export const aeWaitingMemo: { tag: string | null; list: AeWaitingList | null } = {
  tag: null,
  list: null,
};

/** The acts posted and not yet answered, by item id: the item is queued, but not settled. */
export const aeActsInFlight = new Set<string>();

/** When each chat was last seen running, by id: a list read begun before that may still call it stopped. */
export const aeSeenRunning = new Map<string, number>();

/** Forget the last read and every act on its way, as a fresh page starts. */
export function aeResetWaitingMemo(): void {
  aeWaitingMemo.tag = null;
  aeWaitingMemo.list = null;
  aeActsInFlight.clear();
  aeSeenRunning.clear();
}
