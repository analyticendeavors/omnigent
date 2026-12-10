// The waiting list's query key, in a file of its own so the chat store's queue code can refresh
// the list without importing the card module (omnigent-ae, 2026-12-10).

export const AE_WAITING_QUERY_KEY = ["ae", "cards-waiting"] as const;
