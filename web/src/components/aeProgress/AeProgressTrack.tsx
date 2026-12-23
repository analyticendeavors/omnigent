// The progress part of the workspace bar's first row; a click opens the
// action dock's tray at the timeline. Its pill counts what waits on the user in
// this chat (`aeOnYouCount`), and with open questions but no record it is that
// pill alone.

import { PauseIcon } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import {
  AE_PROGRESS_WARN_TEXT,
  AE_SEGMENT_CAP,
  aeCapSegments,
  aeLeft,
  aeLeftText,
  aeLeftSegments,
  aeTrackFinish,
  aeTrackLabel,
  aeTrackWaitLine,
  type AeProgressView,
} from "@/lib/aeProgress";
import { aeHandedOffTrackLabel } from "@/lib/aeFamilyHandedOff";
import { aeGettingReadyCountText, aeKeptCountText } from "@/lib/aeMergeForMe";
import { cn } from "@/lib/utils";
import { AeHandedOffPill } from "./AeHandedOffPill";
import { AeProgressBar } from "./AeProgressMarks";

// Each tier is the track button's own width (measured 2026-12-09: 309 px at a
// 1210 px window, 131 to 144 px on a 390 px phone). The blocks take the room
// the words leave, 48 to 120 px, then the finish goes. Under 200 px the blocks
// become a thin line under the words, so "14 left" (39 px) and "2 on you"
// (73 px) keep the row. The widest pair, "120 left" and "12 on you", needs
// 133 px; under that the pill ends in an ellipsis, and it goes under 110 px.
const FINISH_GONE = "@max-[260px]:hidden";
const BLOCKS_GONE = "@max-[200px]:hidden";
const LINE_SHOWN = "hidden @max-[200px]:flex";
// The 3 px line sits 1 px off the 24 px button's bottom (top at 20 px). The row ends 8 px up
// and the pill is 16 px tall there, so 4 px stay clear between the pill and the line.
const ROW_ABOVE_LINE = "@max-[200px]:pb-2 @max-[200px]:leading-4";
const PILL_ABOVE_LINE = "@max-[200px]:leading-[14px]";
const PILL_GONE = "@max-[110px]:hidden";
// With a pop-up open the paused pill (76 px) joins the row, so the steps move out
// (measured 2026-12-13): the blocks give way to the line under 270 px, and under 215 px
// the two pills become one pink "3 on you" pill, so a phone's 131 to 155 px track reads.
const HELD_BLOCKS_GONE = "@max-[270px]:hidden";
const HELD_LINE_SHOWN = "hidden @max-[270px]:flex";
const HELD_ROW_ABOVE_LINE = "@max-[270px]:pb-2 @max-[270px]:leading-4";
const HELD_PILL_ABOVE_LINE = "@max-[270px]:leading-[14px]";
const SPLIT_GONE = "@max-[215px]:hidden";
const JOINED_SHOWN = "hidden @max-[215px]:inline-block";

function OnYouPill({
  onYou,
  className,
  leading = PILL_ABOVE_LINE,
}: {
  onYou: number;
  className?: string;
  leading?: string;
}) {
  return (
    <span
      data-testid="ae-progress-on-you"
      className={cn(
        "min-w-0 shrink-0 truncate rounded-full border border-warning px-2 text-[13px] leading-[18px] font-semibold @max-[200px]:shrink",
        leading,
        AE_PROGRESS_WARN_TEXT,
        className,
      )}
    >
      {onYou} on you
    </span>
  );
}

/** The chat's pop-ups hold it (vote 3A): a filled pink pill, before the on-you pill. */
function PausedPill({
  paused,
  className,
  leading,
}: {
  paused: number;
  className?: string;
  leading: string;
}) {
  return (
    <span
      data-testid="ae-progress-paused"
      className={cn(
        "shrink-0 rounded-full border border-brand-accent bg-brand-accent px-2 text-[13px] leading-[18px] font-semibold whitespace-nowrap text-white",
        leading,
        className,
      )}
    >
      {paused} paused
    </span>
  );
}

/** Both pills, shown on a narrow track: the pop-ups and the rest in one pink pill. */
function JoinedPill({
  count,
  className,
  leading,
}: {
  count: number;
  className?: string;
  leading: string;
}) {
  return (
    <span
      data-testid="ae-progress-joined"
      className={cn(
        "min-w-0 shrink truncate rounded-full border border-brand-accent bg-brand-accent px-1.5 text-[13px] leading-[18px] font-semibold text-white @max-[160px]:px-1",
        leading,
        JOINED_SHOWN,
        className,
      )}
    >
      <PauseIcon aria-hidden className="mr-0.5 inline-block size-3 align-[-1px]" />
      {count} on you
    </span>
  );
}

/**
 * The paused and on-you pills; with both, a narrow track shows them joined. `lined`: the row
 * sits above the progress line, which shows under 270 px while paused, else under 200 px.
 */
function Pills({
  paused,
  onYou,
  className,
  lined = false,
}: {
  paused: number;
  onYou: number;
  className?: string;
  lined?: boolean;
}) {
  const both = paused > 0 && onYou > 0;
  const leading = lined && paused > 0 ? HELD_PILL_ABOVE_LINE : PILL_ABOVE_LINE;
  return (
    <>
      {paused > 0 && (
        <PausedPill
          paused={paused}
          leading={leading}
          className={cn(className, both && SPLIT_GONE)}
        />
      )}
      {onYou > 0 && (
        <OnYouPill onYou={onYou} leading={leading} className={cn(className, both && SPLIT_GONE)} />
      )}
      {both && <JoinedPill count={paused + onYou} leading={leading} className={className} />}
    </>
  );
}

function TrackRow({
  view,
  nowMs,
  onYou,
  paused,
  wait,
  handed,
  quiet,
}: {
  view: AeProgressView | null;
  nowMs: number;
  onYou: number;
  paused: number;
  wait?: string | null;
  handed: number;
  /** What is on no one (held presses, merges getting ready), named when the bar has nothing else. */
  quiet: string | null;
}) {
  const beside = paused > 0 && onYou > 0 ? 2 : paused > 0 || onYou > 0 ? 1 : 0;
  const handedPill = <AeHandedOffPill count={handed} beside={beside} record={view !== null} />;
  if (!view) {
    return (
      <span className="flex h-full min-w-0 items-center gap-2 whitespace-nowrap">
        <Pills paused={paused} onYou={onYou} />
        {handedPill}
        {quiet && beside === 0 && handed === 0 && (
          <span className="truncate text-muted-foreground">{quiet}</span>
        )}
      </span>
    );
  }
  const segments = aeLeftSegments(view);
  // With no finish to tell, the counts and what holds the work up take its place (vote 3A).
  const finish = aeTrackWaitLine(view.plan, wait) ?? aeTrackFinish(view, undefined, nowMs);
  const held = paused > 0;
  return (
    <>
      <span
        className={cn(
          "flex h-full w-full min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap @max-[160px]:gap-1.5",
          segments.length > 0 && (held ? HELD_ROW_ABOVE_LINE : ROW_ABOVE_LINE),
        )}
      >
        {segments.length > 0 && (
          <AeProgressBar
            segments={aeCapSegments(segments, AE_SEGMENT_CAP.blocks)}
            look="blocks"
            className={cn(
              "max-w-30 min-w-12 grow basis-0 overflow-hidden",
              segments.length > 20 && "gap-px",
              held ? HELD_BLOCKS_GONE : BLOCKS_GONE,
            )}
          />
        )}
        <span data-testid="ae-progress-left" className="shrink-0 font-semibold text-foreground">
          {aeLeftText(aeLeft(view))}
        </span>
        <Pills paused={paused} onYou={onYou} className={PILL_GONE} lined={segments.length > 0} />
        {handedPill}
        {finish !== null && (
          <span
            data-testid="ae-progress-finish"
            className={cn("min-w-0 truncate text-muted-foreground", FINISH_GONE)}
          >
            {finish}
          </span>
        )}
      </span>
      {segments.length > 0 && (
        <AeProgressBar
          segments={aeCapSegments(segments, AE_SEGMENT_CAP.line)}
          look="line"
          testId="ae-progress-line"
          className={cn(
            "pointer-events-none absolute inset-x-1 bottom-px overflow-hidden",
            held ? HELD_LINE_SHOWN : LINE_SHOWN,
          )}
        />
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
    /** Null when the chat has open questions but no progress record. */
    view: AeProgressView | null;
    nowMs: number;
    /** What the pill counts: `aeOnYouCount`. */
    onYou: number;
    /** This chat's pop-ups, which pause it: the pink pill's count. */
    paused?: number;
    /** What the first wait on the owner is ("vote", "merge"), for the line with no finish. */
    wait?: string | null;
    /** Open questions in the handoff chats this chat opened: the grey pill's count. */
    handed?: number;
    /** The chat's presses held through GitHub's limit (`aeKeptRows`). */
    kept?: number;
    /** Look cards with nothing to press yet, in a chat with no plan to show their line. */
    readyLater?: number;
    open: boolean;
    /** The tray's id, while it is open. */
    controls?: string;
    onClick: () => void;
  }
>(function AeProgressTrack(
  {
    view,
    nowMs,
    onYou,
    paused = 0,
    wait = null,
    handed = 0,
    kept = 0,
    readyLater = 0,
    open,
    controls,
    onClick,
  },
  ref,
) {
  const bare = view === null && onYou === 0 && paused === 0;
  const quiet =
    kept > 0 ? aeKeptCountText(kept) : readyLater > 0 ? aeGettingReadyCountText(readyLater) : null;
  return (
    // type="button": this sits inside the composer's form. The container
    // queries inside measure this button, so its row is a child.
    <button
      ref={ref}
      type="button"
      data-testid="ae-progress-track"
      aria-label={
        bare && handed === 0 && quiet
          ? `${quiet}. ${open ? "Close" : "Open"}`
          : aeHandedOffTrackLabel(
              aeTrackLabel(view, undefined, nowMs, open, onYou, paused),
              handed,
              bare,
              open,
            )
      }
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className="@container relative order-first flex h-6 min-w-0 flex-1 cursor-pointer rounded-md text-left text-sm text-foreground outline-hidden hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <TrackRow
        view={view}
        nowMs={nowMs}
        onYou={onYou}
        paused={paused}
        wait={wait}
        handed={handed}
        quiet={quiet}
      />
    </button>
  );
});
