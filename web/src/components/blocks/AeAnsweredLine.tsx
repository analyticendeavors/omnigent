// An answered card as one line (omnigent-ae, 2026-12-01): an icon, the question, the answer,
// and, when the card had something to read, a toggle that opens the same box again. A card
// rebuilt after a reload has no message, so it has no toggle.

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AeReadFirst } from "./AeReadFirst";

export function AeAnsweredLine({
  icon,
  question,
  answer,
  reading,
  plainReading = false,
  readingLabel,
  bare = false,
  className,
  children,
}: {
  icon: ReactNode;
  /** Empty on a rebuilt card; the line then shows the answer alone. */
  question?: string;
  answer: ReactNode;
  /** The text the pending card showed above its question. */
  reading?: string;
  /** The reading was drawn as plain text, not markdown. */
  plainReading?: boolean;
  readingLabel?: string;
  /** Part of a list of lines inside one card: no border or test id of its own. */
  bare?: boolean;
  className?: string;
  /** More under the line, e.g. quoted feedback. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      {...(bare ? {} : { "data-testid": "approval-card", "data-state": "responded" })}
      className={cn(
        "flex min-w-0 flex-col gap-1",
        !bare && "rounded-lg border border-muted px-4 py-2",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-ui">
        <span className="shrink-0">{icon}</span>
        {question && (
          <span className="min-w-0 truncate text-muted-foreground" title={question}>
            {question}
          </span>
        )}
        <span className="shrink-0 font-medium">{answer}</span>
      </div>
      {children}
      {reading && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="self-start text-sm text-primary underline-offset-2 hover:underline"
        >
          {open ? "Hide what you read" : "Show what you read"}
        </button>
      )}
      {reading && open && (
        <AeReadFirst reading={reading} plain={plainReading} label={readingLabel} />
      )}
    </div>
  );
}
