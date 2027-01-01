// How a note from another chat reads in its bubble (omnigent-ae, 2027-01-01): a quiet first line
// that names and links the sending chat, and under the bubble, while the two chats may still
// write without asking, "Sent without asking" with a Stop button.

import { useEffect, useRef, useState } from "react";
import { AePairLinkIcon } from "@/components/AePairLinkIcon";
import { type AePairNote, stopAePair, useAePairActive } from "@/lib/aePairNote";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";

export function AePairNoteHeader({ note }: { note: AePairNote }) {
  const { search } = useLocation();
  return (
    <p
      className="mb-2 text-[.93em] text-foreground/75 [overflow-wrap:anywhere]"
      data-testid="ae-pair-note-header"
    >
      Note from the chat "
      <Link
        to={{ pathname: `/c/${note.id}`, search: sessionNavigationSearch(search) }}
        className="rounded-sm underline decoration-muted-foreground/50 underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {note.title}
      </Link>
      ", not from the user:
    </p>
  );
}

type StopState = "idle" | "busy" | "failed" | "stopped";

export function AePairNoteFooter({
  sessionId,
  other,
  itemId,
  createdAtS,
}: {
  sessionId: string | null;
  other: string;
  itemId: string;
  createdAtS?: number;
}) {
  const active = useAePairActive(sessionId, other, itemId, createdAtS);
  const [state, setState] = useState<StopState>("idle");
  const button = useRef<HTMLButtonElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const hadFocus = useRef(false);
  const ended = state === "stopped" && !active;
  // The button the keyboard was on is gone: the sentence that replaced it takes the focus.
  useEffect(() => {
    if (ended && hadFocus.current && document.activeElement === document.body) {
      line.current?.focus({ preventScroll: true });
    }
  }, [ended]);
  if (!sessionId || (!active && state !== "busy" && !ended)) return null;

  const stop = async () => {
    if (state === "busy") return;
    setState("busy");
    try {
      await stopAePair(sessionId, other);
      hadFocus.current = document.activeElement === button.current;
      setState("stopped");
    } catch {
      setState("failed");
    }
  };
  return (
    <div
      className="mt-[7px] flex max-w-full items-center justify-end gap-2 px-1.5 py-[3px] text-sm text-muted-foreground"
      data-testid="ae-pair-note-footer"
    >
      <AePairLinkIcon className="size-4" />
      <span ref={line} tabIndex={-1} role="status" className="min-w-0 outline-none">
        {ended
          ? "Stopped. Notes between these two ask again."
          : state === "failed"
            ? "Could not stop it. Notes still go without asking."
            : "Sent without asking"}
      </span>
      {!ended && (
        <button
          ref={button}
          type="button"
          onClick={() => void stop()}
          // aria-disabled, not disabled: a disabled button would drop the keyboard's focus.
          aria-disabled={state === "busy" || undefined}
          aria-label="Stop notes without asking between these two chats"
          // Under a finger the button is 44 px tall; the box drawn inside it keeps its size.
          className="group/stop flex min-h-7 shrink-0 cursor-pointer items-center outline-none aria-disabled:cursor-default aria-disabled:opacity-60 pointer-coarse:-my-2 pointer-coarse:min-h-11"
        >
          <span className="flex min-h-7 items-center rounded-md border bg-muted/40 px-2.5 text-foreground group-hover/stop:bg-muted group-focus-visible/stop:ring-2 group-focus-visible/stop:ring-ring">
            {state === "busy" ? "Stopping…" : "Stop"}
          </span>
        </button>
      )}
    </div>
  );
}
