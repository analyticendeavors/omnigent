// A stopped chat's one row in Your move (omnigent-ae, 2026-12-14, vote A "One row each"): its
// title, a short cause, the time, then Retry, Fix it, Open and x. Retry does what the chat's own
// error banner does; Fix it asks the chat that draws the list to find the cause and fix it.

import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { aeDeliver } from "@/lib/aeWaitingInbox";
import { continueFailedTurn, getSession, retrySession } from "@/lib/sessionsApi";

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

/** Every code the error banner offers Retry for, as RETRYABLE_ERROR_CODES there (a test pins it). */
export const AE_RETRYABLE_CODES: ReadonlySet<string> = new Set([
  "required_terminal_exited",
  "terminal_launch_failed",
  "runner_disconnected",
  "runner_failed_to_start",
  "runner_unavailable",
  "rate_limit_exceeded",
  "transient_upstream_error",
  "connection_error",
]);

/** The server's phrase for a cause it has no phrase for. */
export const AE_STOPPED_OTHER = "stopped with an error";
const LOST_RUNNER = "lost its runner";
/** The server's fixed phrases (STOPPED_REASONS in your_move.py); nothing else reaches a line. */
const PHRASES = new Set([
  LOST_RUNNER,
  "hit a rate limit",
  "ran out of context",
  "hit its budget",
  "model service error",
  AE_STOPPED_OTHER,
]);
/** An older server sends no code: these phrases stand for a continue code. */
const CONTINUE_REASONS = new Set(["model service error", "hit a rate limit"]);

/** The chat's title and the short cause; an older server sends only "title: cause" as text. */
export function aeStoppedParts(item: AeWaitingItem): { title: string; cause: string } {
  const reason = item.reason?.trim();
  const named = item.session_title?.trim();
  if (reason) return { title: named || item.text, cause: reason };
  // An older server: the text ends in one of the fixed phrases after ": ".
  const phrase = [...PHRASES].find((one) => item.text.endsWith(`: ${one}`));
  const head = phrase ? item.text.slice(0, -(phrase.length + 2)).trim() : item.text;
  return { title: named || head || item.text, cause: phrase ?? AE_STOPPED_OTHER };
}

/** The cause as one of the server's fixed phrases: any other words read as the generic one. */
export function aeStoppedFixedCause(item: AeWaitingItem): string {
  const { cause } = aeStoppedParts(item);
  return PHRASES.has(cause) ? cause : AE_STOPPED_OTHER;
}

/**
 * What Retry does, the error banner's choice: continue the turn for its continue codes, resume
 * the runner for its other retryable codes and a lost runner, else nothing (Fix it leads).
 */
export function aeStoppedRetry(item: AeWaitingItem): "continue" | "resume" | null {
  const code = item.code?.trim() ?? "";
  const cause = aeStoppedFixedCause(item);
  if (AE_CONTINUE_CODES.has(code)) return "continue";
  if (AE_RETRYABLE_CODES.has(code) || cause === LOST_RUNNER) return "resume";
  if (!code && CONTINUE_REASONS.has(cause)) return "continue";
  return null;
}

/**
 * Retry the stopped chat the way its own error banner would. The chat is read first, as the
 * banner reads its own: a row drawn before the chat resumed, was retried elsewhere, was archived
 * or asked something answers "stale" and posts nothing. Throws what went wrong.
 */
export async function aeRetryStopped(
  sessionId: string,
  how: "continue" | "resume",
): Promise<"sent" | "stale"> {
  const now = await getSession(sessionId);
  if (now.archived || now.status !== "failed" || (now.pendingElicitations?.length ?? 0) > 0) {
    return "stale";
  }
  if (how === "continue") {
    await continueFailedTurn(sessionId);
    return "sent";
  }
  const result = await retrySession(sessionId);
  if (!result.recovered) throw new Error("the chat is already connected; nothing to retry");
  return "sent";
}

/**
 * The line Fix it queues in the chat that draws the list. It carries only the chat's link and a
 * fixed phrase: a chat can rename itself, so its title is never put in an owner's line.
 */
export function aeStoppedFixLine(item: AeWaitingItem): string {
  const sid = encodeURIComponent(item.session_id ?? "");
  return (
    `The chat /c/${sid} stopped: ${aeStoppedFixedCause(item)}. Open it, find the root cause ` +
    "and fix it."
  );
}

/** Fix it: the line goes through *here*'s own queue, like Fix conflicts. */
export function aeFixStopped(here: string, item: AeWaitingItem): void {
  aeDeliver(here, aeStoppedFixLine(item));
}

// Retry's sent time and Fix it's queueing, per failure: a row drawn again keeps them, and the
// same chat failing again (a new time) shows Retry and Fix it again.
const sentAt = new Map<string, number>();
const fixed = new Set<string>();
const failureKey = (item: AeWaitingItem) => `${item.id}@${item.asked_at}`;

export const aeStoppedSentAt = (item: AeWaitingItem): number | null =>
  sentAt.get(failureKey(item)) ?? null;

export function aeMarkStoppedSent(item: AeWaitingItem, atMs: number): void {
  sentAt.set(failureKey(item), atMs);
}

export const aeStoppedFixed = (item: AeWaitingItem): boolean => fixed.has(failureKey(item));

export function aeMarkStoppedFixed(item: AeWaitingItem): void {
  fixed.add(failureKey(item));
}

/** Tests only. */
export function aeResetStoppedSent(): void {
  sentAt.clear();
  fixed.clear();
}
