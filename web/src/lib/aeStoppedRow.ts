// A stopped chat's one row in Your move (omnigent-ae, 2026-12-14, vote A "One row each"): its
// title, a short cause, the time, then Retry, Fix it, Open and x. Retry does what the chat's own
// error banner does; Fix it asks the chat that draws the list to find the cause and fix it.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { aeDeliver } from "@/lib/aeWaitingInbox";
import { continueFailedTurn, retrySession } from "@/lib/sessionsApi";

/**
 * The codes whose retry continues the turn in place, as CONTINUE_TURN_ERROR_CODES in
 * components/blocks/StatusBlocks.tsx (a component module, so not imported here; a test keeps the
 * two equal).
 */
export const AE_CONTINUE_CODES: ReadonlySet<string> = new Set([
  "rate_limit_exceeded",
  "transient_upstream_error",
  "connection_error",
]);

/** Causes a retry fails on the same way: the row offers Fix it alone. */
const NO_RETRY_CODES = new Set(["context_length_exceeded", "budget_exhausted"]);
const NO_RETRY_REASONS = new Set(["ran out of context", "hit its budget"]);
/** An older server sends no code: these phrases stand for a continue code. */
const CONTINUE_REASONS = new Set(["model service error", "hit a rate limit"]);

/** The server's phrase for a cause it has no phrase for. */
export const AE_STOPPED_OTHER = "stopped with an error";

/** The chat's title and the short cause; an older server sends only "title: cause" as text. */
export function aeStoppedParts(item: AeWaitingItem): { title: string; cause: string } {
  const title = item.session_title?.trim() || item.text;
  const reason = item.reason?.trim();
  if (reason) return { title, cause: reason };
  const prefix = `${title}: `;
  const cause = item.text.startsWith(prefix) ? item.text.slice(prefix.length).trim() : "";
  return { title, cause: cause || AE_STOPPED_OTHER };
}

/**
 * What Retry does: continue the failed turn, resume the runner (the error banner's choice for
 * every other code), or nothing when a retry would fail the same way.
 */
export function aeStoppedRetry(item: AeWaitingItem): "continue" | "resume" | null {
  const code = item.code?.trim() ?? "";
  const { cause } = aeStoppedParts(item);
  if (NO_RETRY_CODES.has(code) || NO_RETRY_REASONS.has(cause)) return null;
  if (AE_CONTINUE_CODES.has(code)) return "continue";
  if (!code && CONTINUE_REASONS.has(cause)) return "continue";
  return "resume";
}

/** Retry the stopped chat the way its own error banner would; throws what went wrong. */
export async function aeRetryStopped(sessionId: string, how: "continue" | "resume"): Promise<void> {
  if (how === "continue") {
    await continueFailedTurn(sessionId);
    return;
  }
  const result = await retrySession(sessionId);
  if (!result.recovered) throw new Error("the chat is already connected; nothing to retry");
}

/** The line Fix it queues in the chat that draws the list. */
export function aeStoppedFixLine(item: AeWaitingItem): string {
  const { title, cause } = aeStoppedParts(item);
  const sid = item.session_id ?? "";
  return (
    `The chat "${title}" (/c/${sid}) stopped: ${cause}. Find the root cause of why it stopped, ` +
    "name it, and fix it."
  );
}

/** Fix it: the line goes through *here*'s own queue, like Fix conflicts. */
export function aeFixStopped(here: string, item: AeWaitingItem): void {
  aeDeliver(here, aeStoppedFixLine(item));
}

// Retry's sent time per failure, so a row drawn again keeps its sent state; a new failure has a
// new time and shows Retry again.
const sentAt = new Map<string, number>();
const sentKey = (item: AeWaitingItem) => `${item.id}@${item.asked_at}`;

export const aeStoppedSentAt = (item: AeWaitingItem): number | null =>
  sentAt.get(sentKey(item)) ?? null;

export function aeMarkStoppedSent(item: AeWaitingItem, atMs: number): void {
  sentAt.set(sentKey(item), atMs);
}

/** Tests only. */
export function aeResetStoppedSent(): void {
  sentAt.clear();
}
