// A queued message leaves the queue before its POST, so nothing else can send it too. Until the
// server answered, only this page's memory held it: a reload in between lost it without a word
// (omnigent-ae, 2026-12-23). The lines on their way are listed here, and the stored copy of the
// queue (aeQueuePersist.ts) keeps them. After a reload such a line waits for Retry: the server may
// have it, and a terminal chat forgets a message's id once it is in the transcript, so sending it
// again unasked could run it twice. The reload itself aborts the POST, and the page may still run
// that failure, so a line put back after a send without an answer (`aeMayHaveArrived`) counts too.

import type { QueuedMessage } from "@/store/chatStore";

/** Each line on its way, with the ids of the lines that were ahead of it. */
const sending = new Map<QueuedMessage, ReadonlySet<string>>();
let onChange: (() => void) | null = null;

/** The queued messages whose send has no answer yet, oldest first. */
export const aeQueueSending = (): readonly QueuedMessage[] => [...sending.keys()];

/** `queue` with the lines on their way back in their places, for the stored copy. */
export function aeQueueWithSending(
  queue: readonly QueuedMessage[],
): { message: QueuedMessage; sending: boolean }[] {
  const all = queue.map((message) => ({ message, sending: false }));
  for (const [message, ahead] of sending) {
    if (all.some((line) => line.message.queueId === message.queueId)) continue;
    let at = all.length;
    while (at > 0 && !ahead.has(all[at - 1]!.message.queueId)) at -= 1;
    all.splice(at, 0, { message, sending: true });
  }
  return all;
}

/** Called after a send ended, so the stored copy drops its line. */
export function aeOnQueueSendingChange(listener: (() => void) | null): void {
  onChange = listener;
}

/**
 * List `message` as on its way. Call it with the queue the message is still in, and the result
 * once its send ended and a failed one is back in the queue.
 */
export function aeQueueSendStarts(
  message: QueuedMessage,
  queue: readonly QueuedMessage[],
): () => void {
  const place = queue.findIndex((m) => m.queueId === message.queueId);
  // A line already on its way left the queue, and still comes first.
  const ahead = [...sending.keys(), ...queue.slice(0, Math.max(place, 0))];
  sending.set(message, new Set(ahead.map((m) => m.queueId)));
  return () => {
    if (sending.delete(message)) onChange?.();
  };
}

/** The notice for a queued message a policy refused in a chat the user is not looking at. */
export function aeDeniedText(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  const start = line.length > 60 ? `${line.slice(0, 57)}...` : line;
  return `Not sent, a policy blocked it: "${start}". It waits in its chat for Retry.`;
}
