// The owner's answered acts the server holds for this chat until it is free (round 4, 2B with 1A):
// "3 answered · sends when the chat is free · Show · Undo". Show lists each act with its own
// Undo; Undo on the line takes them all back. Read from the waiting list, so every tab agrees.

import { useState } from "react";
import { showToast } from "@/components/ui/toast";
import { AE_BTN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { AeActRefused, aeUndoQueued } from "@/lib/aeServerQueue";
import { cn } from "@/lib/utils";

const LINK = "shrink-0 font-semibold text-amber-700 hover:underline dark:text-[#e8a23a]";

/** "3 answered · sends when the chat is free", the dock's words for the held acts. */
export function aeQueuedLine(count: number): string {
  return `${count} answered · sends when the chat is free`;
}

/** Why an Undo did not take the act back, in the owner's words. */
function undoRefusal(error: unknown): string {
  const status = error instanceof AeActRefused ? error.status : null;
  if (status === 404) return "Nothing left to undo: it was already sent or taken back.";
  if (status === 409) return "Too late to undo: it is being sent now.";
  return `Could not undo it: ${error instanceof Error ? error.message : "no answer"}. Try again.`;
}

function undo(ids: readonly string[]) {
  Promise.all(ids.map((id) => aeUndoQueued(id))).catch((error: unknown) =>
    showToast(undoRefusal(error)),
  );
}

export function AeQueuedAnswers({
  queued,
  inBar = false,
  short = false,
}: {
  queued: readonly AeWaitingItem[];
  /** A chat with no track has no tray: the line sits in the bar and its list opens above it. */
  inBar?: boolean;
  /** Beside the track while its tray is closed: "N answered" and Undo; the tray has the rest. */
  short?: boolean;
}) {
  const [shown, setShown] = useState(false);
  if (queued.length === 0) return null;
  const ids = queued.flatMap((one) => (one.queue_id ? [one.queue_id] : []));
  const line = aeQueuedLine(queued.length);
  return (
    // Its own full-width row at the top of the tray (vote 2B); Show opens the list in place below.
    // In the bar it is not positioned, so its list spans the bar as the tray does.
    <div
      className={
        short
          ? "order-first min-w-0 shrink-0"
          : inBar
            ? "min-w-0 shrink"
            : "mt-1 mb-1.5 rounded-lg bg-muted/70 px-2.5 py-1.5"
      }
      data-testid="ae-queued-answers"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="min-w-0 flex-1 truncate text-muted-foreground"
          title={short ? line : undefined}
          data-testid="ae-queued-line"
        >
          {short ? `${queued.length} answered` : line}
        </span>
        {!short && (
          <button
            type="button"
            className={LINK}
            aria-expanded={shown}
            onClick={() => setShown((was) => !was)}
            data-testid="ae-queued-show"
          >
            {shown ? "Hide" : "Show"}
          </button>
        )}
        <button
          type="button"
          className={LINK}
          disabled={ids.length === 0}
          onClick={() => undo(ids)}
          data-testid="ae-queued-undo-all"
        >
          Undo
        </button>
      </div>
      {shown && !short && (
        <ul
          className={
            inBar
              ? "absolute inset-x-0 bottom-full z-20 mb-1 rounded-xl border border-amber-500/40 bg-card-solid p-2 shadow-lg"
              : "mt-1 border-t border-border/60 pt-1"
          }
          data-testid="ae-queued-list"
        >
          <li className="px-1 pb-1 text-[11.5px] text-muted-foreground">
            {queued.length === 1 ? "1 answer" : `${queued.length} answers`} queued, sent as one
            message when the chat is free
          </li>
          {queued.map((one) => (
            <li
              key={one.id}
              className="flex min-w-0 items-center gap-2 px-1 py-1"
              data-testid="ae-queued-item"
              data-item={one.id}
            >
              <span className="min-w-0 flex-1 truncate" title={one.queued_line ?? one.text}>
                {one.session_title ? `${one.session_title}: ` : ""}
                {one.queued_line ?? one.text}
              </span>
              <button
                type="button"
                className={cn(AE_BTN, AE_BTN_OTHER, "shrink-0")}
                disabled={!one.queue_id}
                onClick={() => undo([one.queue_id!])}
                data-testid="ae-queued-undo"
              >
                Undo
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
