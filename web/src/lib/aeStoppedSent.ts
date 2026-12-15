// What the owner already did to a stopped chat's row (Retry sent, Fix it queued), by the chat's
// id (omnigent-ae, 2026-12-14). Not by the item's time: that is the chat's updated_at, and a
// Retry itself moves it, so a poll before the turn starts would offer Retry again. An entry ends
// when the chat's stopped item leaves the full waiting list, or 90 seconds after the tap, so a
// chat that fails again later offers both buttons again. No imports, so the list's fetch can
// prune it without a cycle.

/** How long a tap holds the row's sent or queued state without a list that clears it. */
export const AE_STOPPED_HOLD_MS = 90_000;

const sent = new Map<string, number>();
const fixed = new Map<string, number>();

function read(map: Map<string, number>, sessionId: string, nowMs: number): number | null {
  const at = map.get(sessionId);
  if (at === undefined) return null;
  if (nowMs - at >= AE_STOPPED_HOLD_MS) {
    map.delete(sessionId);
    return null;
  }
  return at;
}

/** When Retry was sent for the chat, epoch ms; null when not, or no longer held. */
export const aeStoppedSentAt = (sessionId: string, nowMs = Date.now()) =>
  read(sent, sessionId, nowMs);

/** When Fix it was queued for the chat, epoch ms; null when not, or no longer held. */
export const aeStoppedFixedAt = (sessionId: string, nowMs = Date.now()) =>
  read(fixed, sessionId, nowMs);

export function aeMarkStoppedSent(sessionId: string, atMs = Date.now()): void {
  sent.set(sessionId, atMs);
}

export function aeMarkStoppedFixed(sessionId: string, atMs = Date.now()): void {
  fixed.set(sessionId, atMs);
}

/**
 * Forget every chat whose stopped item is not in a full list: it recovered or was dismissed.
 * A list whose stopped part could not be read clears nothing.
 */
export function aeStoppedPrune(list: {
  items: readonly { kind: string; session_id: string | null }[];
  degraded: readonly string[];
}): void {
  if (list.degraded.includes("stopped")) return;
  const still = new Set(
    list.items.flatMap((item) =>
      item.kind === "stopped" && item.session_id ? [item.session_id] : [],
    ),
  );
  for (const map of [sent, fixed]) {
    for (const sessionId of [...map.keys()]) if (!still.has(sessionId)) map.delete(sessionId);
  }
}

/** Tests only. */
export function aeResetStoppedSent(): void {
  sent.clear();
  fixed.clear();
}

/** Tests only: how many chats are held. */
export const aeStoppedHeldCount = () => new Set([...sent.keys(), ...fixed.keys()]).size;
