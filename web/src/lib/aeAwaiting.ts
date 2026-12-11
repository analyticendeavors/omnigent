// A chat waits on its owner at one of two levels (omnigent-ae, needs-levels vote, 2026-12-10):
// paused, when a pop-up or approval prompt holds the chat until it is answered; waiting, when
// only open question cards are filed and the chat keeps working. Both show beside the running
// spinner, never in its place.

export type AeAwaitingLevel = "paused" | "waiting";

export interface AeAwaiting {
  kind: "awaiting";
  /** Pop-ups and approval prompts the chat is parked on. */
  count: number;
  /** Open question cards, set only when there is one. */
  cards?: number;
  /** The chat is also running: its row keeps the spinner beside the marker. */
  running?: true;
  /** A folded family's roll-up: the marker counts every question in the family. */
  family?: true;
}

/** The awaiting state; `cards` is set only when the chat has an open question card. */
export function aeAwaitingState(count: number, cards: number, running = false): AeAwaiting {
  return {
    kind: "awaiting",
    count,
    ...(cards > 0 ? { cards } : {}),
    ...(running ? { running: true as const } : {}),
  };
}

/** A pop-up pauses the chat; cards alone wait while it keeps working. */
export function aeAwaitingLevel(count: number): AeAwaitingLevel {
  return count > 0 ? "paused" : "waiting";
}

/** The waiting level's amber, the same as the waiting cards' kind tag. */
export const AE_AWAITING_AMBER = "text-amber-700 dark:text-[#e8a23a]";
/** Text in the paused level's pink, readable on the sidebar and the chat in both themes. */
export const AE_AWAITING_PINK_TEXT = "text-pink-700 dark:text-pink-400";

export const AE_AWAITING_TITLE: Record<AeAwaitingLevel, string> = {
  paused: "Paused until you answer",
  waiting: "Waiting on you, chat keeps working",
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The tooltip's second line: "1 approval prompt", "2 questions", or both. */
export function aeAwaitingDetail(count: number, cards = 0, family = false): string {
  const parts = [
    count > 0 ? plural(count, "approval prompt") : "",
    cards > 0 ? plural(cards, "question") : "",
  ].filter(Boolean);
  return parts.join(" and ") + (family ? " in this family" : "");
}

/** The family count beside the bubble, capped so its slot keeps one width. */
export function aeAwaitingCountLabel(total: number): string {
  return total > 9 ? "9+" : String(total);
}

/**
 * A folded lead's marker: its own state with its hidden sessions' pop-ups and cards added, at
 * the strongest level among them; null when no one in the family waits. Running stays the
 * lead's own, since a folded child's spinner already has its slot.
 */
export function aeFamilyAwaiting<S extends { kind: string }>(
  own: S | AeAwaiting | null,
  hidden: { count: number; cards: number } | null,
): S | AeAwaiting | null {
  // Only hidden sessions make it a family's count: a lead's own cards alone stay its own.
  if (hidden === null || hidden.count + hidden.cards === 0) return own;
  const mine = own?.kind === "awaiting" ? (own as AeAwaiting) : null;
  const count = (mine?.count ?? 0) + hidden.count;
  const cards = (mine?.cards ?? 0) + hidden.cards;
  const running = mine ? mine.running === true : own?.kind === "running";
  return { ...aeAwaitingState(count, cards, running), family: true };
}
