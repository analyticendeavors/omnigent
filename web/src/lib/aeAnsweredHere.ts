// Cards answered in this tab (omnigent-ae, 2026-12-10). An answer waits in the chat's queue while
// the chat works, and the server hears of it only when the line sends; until then the card kept
// its row, its "on you" count and the sidebar mark. This hides it the moment the answer is
// queued and shows it again, with an error line, only if the send fails or the line is deleted.
// A reload hides them again from the stored queue (aeQueuePersist.ts).
// A per-tab stand-in: once the server records an answer as it is queued, delete this file and
// its callers. It imports nothing of the app, so the store and the card modules can both use it.

import { useSyncExternalStore } from "react";

const hidden = new Set<string>();
const failed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders when a card is hidden or shown again; the number changes each time. */
export function useAeAnsweredHere(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** The answer to *itemId* was queued here: hide its card until the list drops it. */
export function aeHideAnswered(itemId: string): void {
  hidden.add(itemId);
  failed.delete(itemId);
  changed();
}

/** What a queued line says of itself, as far as this file needs it. */
interface QueuedAnswer {
  aeAction?: { kind: string; itemId: string };
  requiresRetry?: boolean;
}

/** After a reload: hide the cards whose answers still wait in the queue; a held line shows failed. */
export function aeHideRestoredAnswers(lines: readonly QueuedAnswer[]): void {
  let hit = false;
  for (const line of lines) {
    if (line.aeAction?.kind !== "answer") continue;
    hidden.add(line.aeAction.itemId);
    if (line.requiresRetry) failed.add(line.aeAction.itemId);
    else failed.delete(line.aeAction.itemId);
    hit = true;
  }
  if (hit) changed();
}

/** The answer's send failed: show the card again, with an error line. */
export function aeAnswerNotSent(itemId: string): void {
  if (!hidden.has(itemId) || failed.has(itemId)) return;
  failed.add(itemId);
  changed();
}

/** A retry of that answer is sending: hide the card again. */
export function aeAnswerSendingAgain(itemId: string): void {
  if (!failed.delete(itemId)) return;
  changed();
}

/** Whether the card's answer from this tab failed to send. */
export function aeAnswerFailed(itemId: string): boolean {
  return failed.has(itemId);
}

/** A queued line was deleted: when it was a card's answer, that card is open again. */
export function aeAnsweredDequeued(action: QueuedAnswer["aeAction"]): void {
  if (action?.kind !== "answer" || !hidden.delete(action.itemId)) return;
  failed.delete(action.itemId);
  changed();
}

/** Whether this tab hides the card: answered here and not failed. */
export function aeAnsweredHidden(itemId: string): boolean {
  return hidden.has(itemId) && !failed.has(itemId);
}

let lastIn: readonly { id: string }[] | null = null;
let lastVersion = -1;
let lastOut: readonly { id: string }[] = [];

/**
 * *items* less the cards hidden here, the same array while nothing changed (so caches keyed on
 * it hold). An id a whole read (*complete*: no degraded source) no longer has is forgotten, so a
 * card restored later is shown; a partial read forgets nothing.
 */
export function aeShownItems<T extends { id: string }>(
  items: readonly T[],
  complete = true,
): readonly T[] {
  if (items === lastIn && version === lastVersion) return lastOut as readonly T[];
  if (complete && hidden.size > 0) {
    const present = new Set(items.map((item) => item.id));
    for (const id of hidden) {
      if (!present.has(id)) {
        hidden.delete(id);
        failed.delete(id);
      }
    }
  }
  const out = hidden.size === 0 ? items : items.filter((item) => !aeAnsweredHidden(item.id));
  lastIn = items;
  lastVersion = version;
  lastOut = out;
  return out;
}

/** Test seam. */
export function aeResetAnsweredHere(): void {
  hidden.clear();
  failed.clear();
  lastIn = null;
  changed();
}
