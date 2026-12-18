// Resting chats in the sidebar (omnigent-ae, 2026-12-18, session limit step 6): a working chat
// where nothing has moved for a while keeps its place, its row turns grey and its status icon
// becomes a moon. The ids come from `GET /v1/ae/capacity` (`useAeServerSlots` keeps them fresh),
// so the sidebar and the limit read one count. Off on the server (`AE_RESTING_MOON=0`): none.
// A plain store, not a query, so a status icon needs no query client to read it.

import { useSyncExternalStore } from "react";

let resting: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

/** Keeps the server's last answer; a change wakes the rows that read it. */
export function aeSetRestingIds(ids: readonly string[]): void {
  const next = new Set(ids);
  if (next.size === resting.size && [...next].every((id) => resting.has(id))) return;
  resting = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => resting;

/** Whether the server called this chat resting in its last answer. */
export function useAeResting(id: string | undefined): boolean {
  const ids = useSyncExternalStore(subscribe, read, read);
  return id !== undefined && ids.has(id);
}
