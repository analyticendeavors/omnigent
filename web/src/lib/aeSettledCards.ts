// A card that leaves the waiting list (answered, sent from the queue, closed) settles the step
// that names it. The progress view is read on its own timer, so for a while it still says the
// step and its card are open, and Your move rebuilds the step as a task row. Spotting the
// departure lets the progress view be read again at once.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";

interface WaitingListShape {
  items?: readonly Pick<AeWaitingItem, "id">[];
  queued?: readonly Pick<AeWaitingItem, "id">[];
  degraded?: readonly string[];
}

/** The ids a list shows, open or queued. */
export function aeListedIds(list: WaitingListShape | undefined | null): Set<string> {
  return new Set([...(list?.items ?? []), ...(list?.queued ?? [])].map((item) => item.id));
}

/**
 * The ids of a healthy read, or null for one to ignore: no body, or a list that names a degraded
 * part (it may omit cards that are still open, so it is neither compared nor kept as the baseline).
 */
export function aeHealthyIds(list: WaitingListShape | undefined | null): Set<string> | null {
  if (!list || (list.degraded?.length ?? 0) > 0) return null;
  return aeListedIds(list);
}

/** Whether a card the previous list showed (open or queued) is gone from the next. */
export function aeCardSettled(prev: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  for (const id of prev) if (!next.has(id)) return true;
  return false;
}

const acted = new WeakMap<object, Set<string>>();

/** True once per waiting-list read and chat: the first mounted caller to ask acts, the rest stand down. */
export function aeFirstToAct(list: object, sessionId: string | null): boolean {
  const key = sessionId ?? "";
  const seen = acted.get(list) ?? new Set<string>();
  acted.set(list, seen);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}
