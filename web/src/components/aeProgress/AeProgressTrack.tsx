// The one-row progress track above the message box; a click raises the
// timeline sheet from it.

import { Fragment, useContext, useEffect, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { ChevronUpIcon } from "lucide-react";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useAeProgress } from "@/hooks/useAeProgress";
import {
  AE_PROGRESS_MAX_DOTS,
  AE_PROGRESS_WARN_TEXT,
  aeCountText,
  aeFinishText,
  aeNeedsYou,
  aeProgressSegments,
  aeProgressShows,
  aeTrackLabel,
  aeTrackSummary,
  type AeProgressState,
  type AeProgressView,
} from "@/lib/aeProgress";
import { cn } from "@/lib/utils";
import { AeProgressBar, AeProgressMark } from "./AeProgressMarks";
import { AeProgressSheet } from "./AeProgressSheet";

// The dots cannot shrink, so a row too narrow for them draws the bar instead.
// The bar can shrink to nothing: the count, finish and caret never clip.
const NARROW = {
  few: { dots: "@max-[340px]:hidden", bar: "@max-[340px]:flex" },
  many: { dots: "@max-[380px]:hidden", bar: "@max-[380px]:flex" },
};

// Under 48px the bar reads as ticks, so it goes. The row width where that
// happens grows with a finish that carries a weekday and with a two-digit count.
const BAR_GONE = {
  short: { small: "@max-[230px]:hidden", large: "@max-[244px]:hidden" },
  long: { small: "@max-[262px]:hidden", large: "@max-[276px]:hidden" },
};

function barGone(count: string, finish: string | null) {
  const byFinish = BAR_GONE[(finish?.length ?? 0) > "about 12:30 PM".length ? "long" : "short"];
  return byFinish[count.length > "2 of 7".length ? "large" : "small"];
}

function Dots({ segments, gone }: { segments: AeProgressState[]; gone: string }) {
  if (segments.length === 0) return null;
  if (segments.length > AE_PROGRESS_MAX_DOTS) {
    return (
      <AeProgressBar
        segments={segments}
        className={cn("w-35 min-w-0 shrink overflow-hidden", gone)}
      />
    );
  }
  const narrow = NARROW[segments.length > 8 ? "many" : "few"];
  return (
    <>
      <span
        aria-hidden="true"
        data-testid="ae-progress-dots"
        className={cn("flex w-35 min-w-0 shrink items-center overflow-hidden", narrow.dots)}
      >
        {segments.map((state, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- positional, never reordered in place
          <Fragment key={index}>
            {index > 0 && (
              <span
                className={cn(
                  "h-0.5 min-w-0 flex-1",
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
      {view.hasRecord && (
        <Dots segments={aeProgressSegments(view)} gone={barGone(aeCountText(view), finish)} />
      )}
      {/* The words share one box, so both forms space their "·" alike. */}
      <span className="flex grow items-center gap-1 text-muted-foreground">
        {view.hasRecord ? (
          <span className="shrink-0 font-semibold text-foreground">{aeCountText(view)}</span>
        ) : (
          <span className="shrink-0">
            <span className="font-semibold text-foreground">No plan yet</span> · {aeCountText(view)}
          </span>
        )}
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
          className={cn(
            "shrink-0",
            aeNeedsYou(view, nowMs)
              ? cn("font-semibold", AE_PROGRESS_WARN_TEXT)
              : view.finishUnknown
                ? "text-muted-foreground"
                : "font-semibold",
          )}
        >
          {/* A space for the read-out text, as before the dots. */} {finish}
        </span>
      )}
    </>
  );
}

/** The time, re-read every 30 s: a wait is reached, and "4 min in" moves, with no new data. */
function useNow(): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return Date.now();
}

function Track({ sessionId, defaultOpen }: { sessionId: string; defaultOpen: boolean }) {
  const { data: view } = useAeProgress(sessionId);
  const [open, setOpen] = useState(defaultOpen);
  // One clock for the track, its label and the sheet, so the three agree.
  const nowMs = useNow();
  if (!aeProgressShows(view)) return null;
  return (
    <div className="@container mx-3 mb-1.5 w-auto">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {/* type="button": this sits inside the composer's form. */}
          <button
            type="button"
            data-testid="ae-progress-track"
            aria-label={aeTrackLabel(view, undefined, nowMs)}
            className="flex h-[34px] w-full items-center gap-3 overflow-hidden @max-[420px]:gap-2 @max-[300px]:gap-1.5 @max-[300px]:px-2 rounded-[10px] border border-border bg-card px-3 text-left text-sm whitespace-nowrap text-foreground outline-hidden hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <TrackRow view={view} nowMs={nowMs} />
            <ChevronUpIcon
              aria-hidden="true"
              data-testid="ae-progress-caret"
              className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-180")}
            />
          </button>
        </PopoverTrigger>
        <AeProgressSheet view={view} nowMs={nowMs} />
      </Popover>
    </div>
  );
}

export function AeProgressTrack({
  sessionId,
  defaultOpen = false,
}: {
  sessionId: string | null;
  defaultOpen?: boolean;
}) {
  // The composer also renders without a query client (its own tests, a bare embed).
  const client = useContext(QueryClientContext);
  // Keyed, so a switch of chat starts with the sheet shut.
  return client && sessionId ? (
    <Track key={sessionId} sessionId={sessionId} defaultOpen={defaultOpen} />
  ) : null;
}
