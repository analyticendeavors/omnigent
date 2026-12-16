// The waiting list's query key, in a file of its own so the chat store's queue code can refresh
// the list without importing the card module (omnigent-ae, 2026-12-10).

export const AE_WAITING_QUERY_KEY = ["ae", "cards-waiting"] as const;

/** The first part of every chat's progress query key: what an act on a card may have settled. */
export const AE_PROGRESS_QUERY_ROOT = "ae-progress";
