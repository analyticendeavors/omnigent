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

/** An act of the owner's a list read must not undo: posted, or refused as already settled. */
export interface AeHeldAct {
  line: string;
  act: string;
  queueId?: string;
  /** The server had settled the item already: it leaves the list instead of showing queued. */
  settled?: boolean;
  /** When the server answered the post; null while it is on its way. */
  endedMs: number | null;
}

/** The held acts by item id: a list read begun before `endedMs` may still show the item open. */
export const aeHeldActs = new Map<string, AeHeldAct>();

/** When each chat was last seen running, by id: a list read begun before that may still call it stopped. */
export const aeSeenRunning = new Map<string, number>();

/** Forget the last read and every act on its way, as a fresh page starts. */
export function aeResetWaitingMemo(): void {
  aeWaitingMemo.tag = null;
  aeWaitingMemo.list = null;
  aeActsInFlight.clear();
  aeHeldActs.clear();
  aeSeenRunning.clear();
}
