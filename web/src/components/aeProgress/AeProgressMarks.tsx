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
  merging: "bg-emerald-500",
  you: "bg-warning",
  waiting: "bg-muted-foreground/25",
};

/** How the bar draws: the sheet's bar, the track's blocks, or the phone's line under the words. */
export type AeProgressBarLook = "bar" | "blocks" | "line";

// The blocks and the line hold only open steps, so waiting reads a shade stronger.
const LOOK: Record<AeProgressBarLook, { bar: string; segment: string; waiting?: string }> = {
  bar: { bar: "gap-0.5", segment: "h-1.5 rounded-full" },
  blocks: { bar: "gap-0.5", segment: "h-2 rounded-[1.5px]", waiting: "bg-muted-foreground/40" },
  line: { bar: "gap-[1.5px]", segment: "h-[3px] rounded-[1px]", waiting: "bg-muted-foreground/40" },
};

/** Segments in the order given (the callers sort them). */
export function AeProgressBar({
  segments,
  className,
  look = "bar",
  testId = "ae-progress-bar",
}: {
  segments: AeProgressSegment[];
  className?: string;
  look?: AeProgressBarLook;
  testId?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      data-look={look}
      className={cn("flex", LOOK[look].bar, className)}
    >
      {segments.map((segment, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- positional, never reordered in place
          key={index}
          data-segment={segment}
          className={cn(
            "min-w-0 flex-1",
            LOOK[look].segment,
            SEGMENT[segment],
            segment === "waiting" && LOOK[look].waiting,
          )}
        />
      ))}
    </span>
  );
}
