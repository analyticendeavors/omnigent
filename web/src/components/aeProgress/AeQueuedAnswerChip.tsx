// A queued message that carries an open item's marker answers it: the queue row shows
// "answers: <name>" and the marker itself is left out of the preview (omnigent-ae, 2026-12-10).
// A failed send (`requiresRetry`) never counts.

import { QueryClientContext } from "@tanstack/react-query";
import { useContext } from "react";
import { aeAnswerName, aeQueuedAnswers, aeStripMarkers } from "@/lib/aeWaitingActions";
import { useAeWaitingList } from "@/lib/aeWaitingCards";
import type { QueuedMessage } from "@/store/chatStore";

/** The item a queued message answers, from the shared waiting list; null when none. */
export function useAeQueuedAnswer(message: QueuedMessage) {
  return aeQueuedAnswers(message, useAeWaitingList().data?.items);
}

const TEXT = "min-w-0 max-w-full truncate";

/** A queued message's words and, when it answers an open item, its chip. */
export function AeQueuedText({ message }: { message: QueuedMessage }) {
  // The strip also renders where no query client is mounted (its own tests and stories).
  if (!useContext(QueryClientContext)) {
    return message.text.trim() ? (
      <span className={TEXT} title={message.text}>
        {message.text}
      </span>
    ) : null;
  }
  return <WithAnswer message={message} />;
}

function WithAnswer({ message }: { message: QueuedMessage }) {
  const item = useAeQueuedAnswer(message);
  const words = item ? aeStripMarkers(message.text) : message.text;
  return (
    <>
      {words.trim() && (
        <span className={TEXT} title={message.text}>
          {words}
        </span>
      )}
      {item && <AnswerChip name={aeAnswerName(item)} />}
    </>
  );
}

/**
 * The chip truncates inside its column: on a phone the row stacks the words over the chip, and a
 * chip that kept its full width ran under the row's Edit, Send now and Remove icons.
 */
export const AE_ANSWER_CHIP_CLASS =
  "min-w-0 max-w-full truncate rounded-full border border-blue-500 px-2 text-[11.5px] text-blue-600 dark:border-[#60a5fa] dark:text-[#93c5fd]";

function AnswerChip({ name }: { name: string }) {
  return (
    <span
      className={AE_ANSWER_CHIP_CLASS}
      title={`answers: ${name}`}
      data-testid="queued-message-answers"
    >
      answers: {name}
    </span>
  );
}
