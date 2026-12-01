// The step marks and the segmented bar the track and the sheet both draw.

import { AE_PROGRESS_STATE_LABEL, type AeProgressState } from "@/lib/aeProgress";
import { cn } from "@/lib/utils";

const MARK: Record<AeProgressState, string> = {
  next: "border-muted-foreground/40",
  running: "border-brand-accent",
  done: "border-success bg-success text-background",
  needs_you: "border-warning bg-warning text-black",
  dropped: "border-muted-foreground/40 text-muted-foreground",
  parked: "border-muted-foreground/40 text-muted-foreground",
};

const GLYPH: Partial<Record<AeProgressState, string>> = {
  done: "✓",
  needs_you: "!",
  parked: "–",
  dropped: "–",
};

/** One step's state. `bare` is the track's dot: no glyph, and the row's name tells it. */
export function AeProgressMark({
  state,
  bare = false,
  className,
}: {
  state: AeProgressState;
  bare?: boolean;
  className?: string;
}) {
  return (
    <span
      {...(bare ? {} : { role: "img", "aria-label": AE_PROGRESS_STATE_LABEL[state] })}
      data-state-mark={state}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[10px] leading-none font-extrabold",
        MARK[state],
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

const SEGMENT: Record<AeProgressState, string> = {
  next: "bg-border",
  running: "bg-brand-accent",
  done: "bg-success",
  needs_you: "bg-warning",
  dropped: "bg-border",
  parked: "bg-border",
};

export function AeProgressBar({
  segments,
  className,
  testId = "ae-progress-bar",
}: {
  segments: AeProgressState[];
  className?: string;
  testId?: string;
}) {
  return (
    <span aria-hidden="true" data-testid={testId} className={cn("flex gap-px", className)}>
      {segments.map((state, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- positional, never reordered in place
          key={index}
          data-segment={state}
          className={cn("h-1.5 min-w-0 flex-1 rounded-full", SEGMENT[state])}
        />
      ))}
    </span>
  );
}
