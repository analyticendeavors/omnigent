// Cards answered in this tab (omnigent-ae, 2026-12-10). An answer waits in the chat's queue while
// the chat works, and the server hears of it only when the line sends; until then the card kept
// its row, its "on you" count and the sidebar mark. This hides it the moment the answer is
// queued and shows it again, with an error line, only if the send fails or the line is deleted.
// A per-tab stand-in: once the server records an answer as it is queued, delete this file and
// its callers. It imports nothing of the app, so the store and the card modules can both use it.

import { useSyncExternalStore } from "react";

interface Hidden {
  /** The markers its answer line carries, so a deleted line with no action still finds it. */
  markers: readonly string[];
}

const hidden = new Map<string, Hidden>();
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
export function aeHideAnswered(itemId: string, markers: readonly string[] = []): void {
  hidden.set(itemId, { markers });
  failed.delete(itemId);
  changed();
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

/** A queued line was deleted: the card it answered is open again. */
export function aeAnsweredDequeued(text: string, itemId?: string): void {
  let hit = false;
  for (const [id, entry] of hidden) {
    if (id === itemId || entry.markers.some((marker) => text.includes(marker))) {
      hidden.delete(id);
      failed.delete(id);
      hit = true;
    }
  }
  if (hit) changed();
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
 * it hold). An id the list no longer has is forgotten: a card restored later is shown.
 */
export function aeShownItems<T extends { id: string }>(items: readonly T[]): readonly T[] {
  if (items === lastIn && version === lastVersion) return lastOut as readonly T[];
  if (hidden.size > 0) {
    const present = new Set(items.map((item) => item.id));
    for (const id of hidden.keys()) {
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
