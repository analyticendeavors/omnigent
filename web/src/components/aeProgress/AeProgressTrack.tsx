// The progress part of the workspace bar's first row; a click opens the
// action dock's tray at the timeline.

import { forwardRef, useEffect, useState } from "react";
import {
  AE_PROGRESS_WARN_TEXT,
  aeLeft,
  aeLeftText,
  aeProgressSegments,
  aeTrackFinish,
  aeTrackLabel,
  type AeProgressView,
} from "@/lib/aeProgress";
import { cn } from "@/lib/utils";
import { AeProgressBar } from "./AeProgressMarks";

// Each tier is the row's own content at its widest: the bar, "15 left", the
// "4 on you" pill and "machine ~12:30 PM Tue", plus the gaps. The finish goes
// first, then the bar narrows. With a pill, the bar goes next and the pill last:
// what waits on the user outranks the bar (measured 2026-12-09 on a phone, where
// the row had 144 px: "15 left" 39 px, "1 on you" 73 px, gaps 8 px).
const FINISH_GONE = "@max-[400px]:hidden";
const BAR_NARROW = "@max-[250px]:w-16";
const BAR_GONE_BESIDE_PILL = "@max-[200px]:hidden";
// 140 px holds the widest pair, "120 left" and "12 on you" (135 px), with room to spare.
const PILL_GONE = "@max-[140px]:hidden";
const BAR_GONE = "@max-[110px]:hidden";

function TrackRow({ view, nowMs }: { view: AeProgressView; nowMs: number }) {
  const segments = aeProgressSegments(view, nowMs);
  const onYou = view.plan?.onYou ?? 0;
  const finish = aeTrackFinish(view, undefined, nowMs);
  return (
    <>
      {segments.length > 0 && (
        <AeProgressBar
          segments={segments}
          thin
          className={cn(
            "w-30 min-w-0 shrink gap-px overflow-hidden",
            BAR_NARROW,
            onYou > 0 ? BAR_GONE_BESIDE_PILL : BAR_GONE,
          )}
        />
      )}
      <span data-testid="ae-progress-left" className="shrink-0 font-semibold text-foreground">
        {aeLeftText(aeLeft(view))}
      </span>
      {onYou > 0 && (
        <span
          data-testid="ae-progress-on-you"
          className={cn(
            "shrink-0 rounded-full border border-warning px-2 text-[13px] leading-[18px] font-semibold",
            AE_PROGRESS_WARN_TEXT,
            PILL_GONE,
          )}
        >
          {onYou} on you
        </span>
      )}
      {finish !== null && (
        <span
          data-testid="ae-progress-finish"
          className={cn("min-w-0 truncate text-muted-foreground", FINISH_GONE)}
        >
          {finish}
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
      <span className="flex w-full min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap @max-[300px]:gap-2">
        <TrackRow view={view} nowMs={nowMs} />
      </span>
    </button>
  );
});
