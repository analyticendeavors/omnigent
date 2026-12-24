// Fix conflicts pressed on several pull requests go to their chat as one message (omnigent-ae,
// 2026-12-23), since each message is a turn. The first line waits a moment in the chat's queue, or
// as long as the chat is busy, and later ones for the same chat join it there.

import { randomUUID } from "@/lib/randomUUID";
import type { QueuedMessage } from "@/store/chatStore";

/** How long a fix line waits for another press; each press starts the wait again. */
export const AE_FIX_JOIN_MS = 5_000;

const TOGETHER = "Do these in one go, then report once.";
const isFix = (line: string) => /^Fix conflicts: PR #\d+ \(/.test(line);

/** Whether a queued message is fix lines only, so another may join it. */
const takesFix = (m: QueuedMessage) =>
  isFix(m.text) &&
  !m.requiresRetry &&
  !m.files?.length &&
  m.text.split("\n").every((line) => isFix(line) || line === TOGETHER);

/** `text` with the fix `line` added; the same line once. */
export function aeJoinFix(text: string, line: string): string {
  const lines = [...new Set([...text.split("\n").filter(isFix), line])];
  return lines.length > 1 ? [...lines, TOGETHER].join("\n") : line;
}

/** The queue with a fix `line` for a chat: in the fix message that waits there, or a new one. */
export function aeQueueFix(
  queue: QueuedMessage[],
  conversationId: string,
  line: string,
  queueId: string,
  now = Date.now(),
): QueuedMessage[] {
  // A new id with new words: the server keeps one message per id.
  const fresh = { stableId: randomUUID().replace(/-/g, ""), aeHoldUntil: now + AE_FIX_JOIN_MS };
  const waits = queue.findLast((m) => m.conversationId === conversationId && takesFix(m));
  if (!waits) return [...queue, { queueId, text: line, conversationId, ...fresh }];
  return queue.map((m) => (m === waits ? { ...m, text: aeJoinFix(m.text, line), ...fresh } : m));
}

/** The chat's next message to send: one that still waits for company lets the others by. */
export const aeNextToSend = (
  queue: readonly QueuedMessage[],
  conversationId: string,
  now = Date.now(),
): QueuedMessage | undefined =>
  queue.find((m) => m.conversationId === conversationId && !(m.aeHoldUntil && m.aeHoldUntil > now));

/** Whether the fix of `prUrl` still waits in this page's queue. */
export const aeFixWaits = (queue: readonly QueuedMessage[], prUrl: string): boolean => {
  const url = prUrl.trim().replace(/\/+$/, "").toLowerCase();
  return queue.some((m) => isFix(m.text) && m.text.toLowerCase().split(/\s+/).includes(url));
};
