// An answered question as one quiet line (omnigent-ae, 2026-12-23). The full card stayed on screen
// with its buttons greyed until the chat settled it, and read as not answered.

import { LoaderCircleIcon } from "lucide-react";
import { type AeWaitingItem, aeQuestionParts } from "@/lib/aeWaitingCards";

export function AeReadingAnswer({
  item,
  note,
  onJump,
}: {
  item: AeWaitingItem;
  /** The words for its state (`aeReadingNote`). */
  note: string;
  onJump: () => void;
}) {
  return (
    <div
      className="mt-1.5 flex min-w-0 items-center gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-[13px]"
      data-testid="ae-q-reading"
      data-item={item.id}
    >
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin"
      />
      <span
        role="status"
        className="shrink-0 font-medium whitespace-nowrap text-foreground"
        data-testid="ae-q-note"
      >
        {note}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={item.text}>
        {aeQuestionParts(item.text).question}
      </span>
      <button
        type="button"
        className="shrink-0 cursor-pointer whitespace-nowrap text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
        onClick={onJump}
        data-testid="ae-q-reading-jump"
      >
        Jump ›
      </button>
    </div>
  );
}
