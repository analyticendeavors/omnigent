// A chat waits on its owner for a pop-up or for an open question card (omnigent-ae,
// 2026-12-09): the sidebar gives both the one "Needs response" marker.

/** The awaiting state; `cards` is set only when the chat has an open question card. */
export function aeAwaitingState(
  count: number,
  cards: number,
): { kind: "awaiting"; count: number; cards?: number } {
  return cards > 0 ? { kind: "awaiting", count, cards } : { kind: "awaiting", count };
}

/** A running chat keeps its spinner: its open cards mark it only once it stops. */
export function aeCardsShown(status: string | null | undefined, cards = 0): number {
  return status === "running" ? 0 : cards;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The marker's tooltip: "1 approval prompt waiting", "2 questions waiting", or both. */
export function aeAwaitingTooltip(count: number, cards = 0): string {
  const parts = [
    count > 0 ? plural(count, "approval prompt") : "",
    cards > 0 ? plural(cards, "question") : "",
  ].filter(Boolean);
  return `${parts.join(" and ")} waiting`;
}
