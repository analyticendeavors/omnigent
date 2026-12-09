// The step marks and the segmented bar the track and the sheet both draw.

import {
  AE_PROGRESS_STATE_LABEL,
  type AeProgressSegment,
  type AeProgressState,
} from "@/lib/aeProgress";
import { cn } from "@/lib/utils";

const MARK: Record<AeProgressState, string> = {
  next: "border-muted-foreground/40",
  running: "border-brand-accent",
  done: "border-success bg-success text-background",
  needs_you: "border-muted-foreground/40",
  dropped: "border-muted-foreground/40 text-muted-foreground",
  parked: "border-muted-foreground/40 text-muted-foreground",
};

const GLYPH: Partial<Record<AeProgressState, string>> = {
  done: "✓",
  parked: "–",
  dropped: "–",
};

/**
 * One step's state. `bare` is the track's dot: no glyph, and the row's name
 * tells it. `you` dashes an open step the user ends in amber.
 */
export function AeProgressMark({
  state,
  bare = false,
  you = false,
  className,
}: {
  state: AeProgressState;
  bare?: boolean;
  you?: boolean;
  className?: string;
}) {
  const yours = you && (state === "next" || state === "needs_you");
  return (
    <span
      {...(bare ? {} : { role: "img", "aria-label": AE_PROGRESS_STATE_LABEL[state] })}
      data-state-mark={state}
      data-you={yours || undefined}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[10px] leading-none font-extrabold",
        yours ? "border-dashed border-warning" : MARK[state],
        className,
      )}
    >
      {state === "running" ? (
        <span className="size-[45%] rounded-full bg-brand-accent motion-safe:animate-pulse" />
      ) : bare ? null : (
        GLYPH[state]
      )}
    </span>
  );
}

const SEGMENT: Record<AeProgressSegment, string> = {
  done: "bg-success",
  running: "bg-brand-accent",
  you: "bg-warning",
  waiting: "bg-muted-foreground/25",
};

/** Segments in the order given (the callers sort them); `thin` is the track's. */
export function AeProgressBar({
  segments,
  className,
  thin = false,
  testId = "ae-progress-bar",
}: {
  segments: AeProgressSegment[];
  className?: string;
  thin?: boolean;
  testId?: string;
}) {
  return (
    <span aria-hidden="true" data-testid={testId} className={cn("flex gap-0.5", className)}>
      {segments.map((segment, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- positional, never reordered in place
          key={index}
          data-segment={segment}
          className={cn(
            "min-w-0 flex-1 rounded-full",
            thin ? "h-[5px] rounded-xs" : "h-1.5",
            SEGMENT[segment],
          )}
        />
      ))}
    </span>
  );
}
