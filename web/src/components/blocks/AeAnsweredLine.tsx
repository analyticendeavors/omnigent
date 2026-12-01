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
  lead,
  tag,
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
  /** Who asked (a sub-agent's card), drawn above the line. */
  lead?: ReactNode;
  /** The policy that asked, muted after the answer. */
  tag?: string;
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
      {lead}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-ui">
        <span className="shrink-0">{icon}</span>
        {question && (
          <span
            className="min-w-0 flex-1 basis-[11rem] truncate text-muted-foreground"
            title={question}
          >
            {question}
          </span>
        )}
        {/* The row wraps: a short answer sits beside the question, a long one takes its own line
            and is cut only at the full row width. */}
        <span
          className="min-w-0 max-w-full truncate font-medium"
          title={typeof answer === "string" ? answer : undefined}
        >
          {answer}
        </span>
        {tag && (
          <span className="min-w-0 max-w-full truncate text-sm text-muted-foreground" title={tag}>
            · {tag}
          </span>
        )}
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
