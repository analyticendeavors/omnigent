// The progress part of the workspace bar's first row; a click opens the
// action dock's tray at the timeline.

import { Fragment, forwardRef, useEffect, useState } from "react";
import {
  AE_PROGRESS_MAX_DOTS,
  aeCountText,
  aeFinishText,
  aeProgressSegments,
  aeTrackLabel,
  aeTrackSummary,
  type AeProgressState,
  type AeProgressView,
} from "@/lib/aeProgress";
import { cn } from "@/lib/utils";
import { AeProgressBar, AeProgressMark } from "./AeProgressMarks";

// The dots cannot shrink, so a row too narrow for them draws the bar instead.
// The bar can shrink to nothing: the count and finish never clip. Each width is
// the row's own content (no padding of its own): the marks, the count and the
// finish at their widest in each size class, plus the gaps between them.
type FinishSize = "none" | "short" | "long";
type CountSize = "small" | "large";

const NARROW: Record<
  "few" | "many",
  Record<FinishSize, Record<CountSize, { dots: string; bar: string }>>
> = {
  few: {
    none: {
      small: { dots: "@max-[154px]:hidden", bar: "@max-[154px]:flex" },
      large: { dots: "@max-[170px]:hidden", bar: "@max-[170px]:flex" },
    },
    short: {
      small: { dots: "@max-[262px]:hidden", bar: "@max-[262px]:flex" },
      large: { dots: "@max-[278px]:hidden", bar: "@max-[278px]:flex" },
    },
    long: {
      small: { dots: "@max-[298px]:hidden", bar: "@max-[298px]:flex" },
      large: { dots: "@max-[314px]:hidden", bar: "@max-[314px]:flex" },
    },
  },
  many: {
    none: {
      small: { dots: "@max-[170px]:hidden", bar: "@max-[170px]:flex" },
      large: { dots: "@max-[186px]:hidden", bar: "@max-[186px]:flex" },
    },
    short: {
      small: { dots: "@max-[278px]:hidden", bar: "@max-[278px]:flex" },
      large: { dots: "@max-[294px]:hidden", bar: "@max-[294px]:flex" },
    },
    long: {
      small: { dots: "@max-[314px]:hidden", bar: "@max-[314px]:flex" },
      large: { dots: "@max-[330px]:hidden", bar: "@max-[330px]:flex" },
    },
  },
};

// Under 48px the bar reads as ticks, so it goes.
const BAR_GONE: Record<FinishSize, Record<CountSize, string>> = {
  none: { small: "@max-[98px]:hidden", large: "@max-[114px]:hidden" },
  short: { small: "@max-[206px]:hidden", large: "@max-[222px]:hidden" },
  long: { small: "@max-[242px]:hidden", large: "@max-[258px]:hidden" },
};

interface RowSize {
  finish: FinishSize;
  count: CountSize;
}

function rowSize(count: string, finish: string | null): RowSize {
  return {
    finish: finish === null ? "none" : finish.length > "about 12:30 PM".length ? "long" : "short",
    count: count.length > "2 of 7".length ? "large" : "small",
  };
}

function Dots({ segments, size }: { segments: AeProgressState[]; size: RowSize }) {
  if (segments.length === 0) return null;
  const gone = BAR_GONE[size.finish][size.count];
  if (segments.length > AE_PROGRESS_MAX_DOTS) {
    return (
      <AeProgressBar
        segments={segments}
        className={cn("w-35 min-w-0 shrink overflow-hidden", gone)}
      />
    );
  }
  const narrow = NARROW[segments.length > 8 ? "many" : "few"][size.finish][size.count];
  return (
    <>
      <span
        aria-hidden="true"
        data-testid="ae-progress-dots"
        className={cn("flex max-w-35 min-w-0 shrink items-center overflow-hidden", narrow.dots)}
      >
        {segments.map((state, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- positional, never reordered in place
          <Fragment key={index}>
            {index > 0 && (
              <span
                className={cn(
                  "h-0.5 w-4 min-w-0 shrink",
                  state === "done" ? "bg-success" : "bg-border",
                )}
              />
            )}
            <AeProgressMark
              state={state}
              bare
              className={segments.length > 8 ? "size-2.5" : "size-[13px]"}
            />
          </Fragment>
        ))}
      </span>
      <AeProgressBar
        segments={segments}
        testId="ae-progress-narrow-bar"
        className={cn("hidden w-35 min-w-0 shrink overflow-hidden", narrow.bar, gone)}
      />
    </>
  );
}

function TrackRow({ view, nowMs }: { view: AeProgressView; nowMs: number }) {
  const { now, more } = aeTrackSummary(view);
  const finish = aeFinishText(view, undefined, nowMs);
  return (
    <>
      <Dots segments={aeProgressSegments(view)} size={rowSize(aeCountText(view), finish)} />
      {/* The words share one box, so both forms space their "·" alike. */}
      <span className="flex grow items-center gap-1 text-muted-foreground">
        <span className="shrink-0 font-semibold text-foreground">{aeCountText(view)}</span>
        {now !== null && (
          <span data-testid="ae-progress-now" className="flex w-0 min-w-0 grow @max-[420px]:hidden">
            {/* The leading spaces are for the read-out text; the layout drops them. */}
            <span className="min-w-0 truncate"> · Now: {now}</span>
            {more > 0 && <span className="shrink-0 pl-1"> · +{more} more</span>}
          </span>
        )}
      </span>
      {finish !== null && (
        <span
          data-testid="ae-progress-finish"
          className={cn("shrink-0", view.finishUnknown ? "text-muted-foreground" : "font-semibold")}
        >
          {/* A space for the read-out text, as before the dots. */} {finish}
        </span>
      )}
    </>
  );
}

/** The time, re-read every 30 s: a wait is reached, and "4 min in" moves, with no new data. */
export function useAeProgressNow(): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return Date.now();
}

export const AeProgressTrack = forwardRef<
  HTMLButtonElement,
  {
    view: AeProgressView;
    nowMs: number;
    open: boolean;
    /** The tray's id, while it is open. */
    controls?: string;
    onClick: () => void;
  }
>(function AeProgressTrack({ view, nowMs, open, controls, onClick }, ref) {
  return (
    // type="button": this sits inside the composer's form. The container
    // queries inside measure this button, so its row is a child.
    <button
      ref={ref}
      type="button"
      data-testid="ae-progress-track"
      aria-label={aeTrackLabel(view, undefined, nowMs, open)}
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className="@container order-first flex h-6 min-w-0 flex-1 cursor-pointer rounded-md text-left text-sm text-foreground outline-hidden hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap @max-[420px]:gap-2 @max-[300px]:gap-1.5">
        <TrackRow view={view} nowMs={nowMs} />
      </span>
    </button>
  );
});
