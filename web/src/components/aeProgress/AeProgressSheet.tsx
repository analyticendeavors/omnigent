// The timeline sheet the track raises: the steps grouped by the user's asks.

import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { PopoverContent } from "@/components/ui/popover";
import { useAeProgress } from "@/hooks/useAeProgress";
import {
  aeAskCounts,
  aeAskHeading,
  aeCountText,
  aeFinishText,
  aeMovedText,
  aeProgressOwner,
  aeProgressSegments,
  aeProgressSteps,
  aeRunningFor,
  aeStartsAfter,
  aeStepTime,
  aeUnknownFinishText,
  aeUnplacedText,
  type AeProgressAsk,
  type AeProgressCheckpoint,
  type AeProgressRow,
  type AeProgressUnplaced,
  type AeProgressView,
} from "@/lib/aeProgress";
import { Link } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { AeProgressBar, AeProgressMark } from "./AeProgressMarks";

/** "4 min in" has to move while the sheet is open, whether or not the data does. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const SMALL = "col-span-2 col-start-2 flex min-w-0 gap-1 text-xs whitespace-nowrap";
const LINK = "shrink-0 text-foreground underline-offset-2 hover:underline";

/** The small line under a row, by who runs it. Null when there is nothing to say. */
function ownerLine(
  step: AeProgressRow,
  startsAfter: string | null,
  nowMs: number,
): ReactNode | null {
  const owner = aeProgressOwner(step.owner);
  const parts: ReactNode[] = [];
  if (owner.kind === "session") {
    parts.push(
      <span key="who" className="min-w-0 truncate">
        {step.ownerLabel ?? "Child chat"}
      </span>,
    );
    if (step.count) parts.push(`step ${step.count[0]} of ${step.count[1]}`);
    parts.push(
      <Link key="open" to={`/c/${owner.id}`} className={LINK}>
        Open chat ›
      </Link>,
    );
  } else if (owner.kind === "agent") {
    parts.push("Helper");
    const running = aeRunningFor(step, nowMs);
    if (running) parts.push(running);
  } else if (owner.kind === "pr") {
    parts.push(
      <a key="pr" href={owner.url} target="_blank" rel="noreferrer" className={LINK}>
        Pull request #{owner.number}
      </a>,
    );
  }
  if (startsAfter) {
    parts.push(
      <span key="after" title={startsAfter} className="min-w-0 truncate">
        {startsAfter}
      </span>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <span className={cn(SMALL, "text-muted-foreground")}>
      {parts.map((part, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- a fixed order, rebuilt whole
          key={index}
          // Only the child's name and the "starts when" clause give way.
          className={cn(
            "flex gap-1",
            (index === 0 && owner.kind === "session") || (startsAfter && index === parts.length - 1)
              ? "min-w-0"
              : "shrink-0",
          )}
        >
          {index > 0 && <span aria-hidden="true">·</span>}
          {typeof part === "string" ? <span>{part}</span> : part}
        </span>
      ))}
    </span>
  );
}

const SUB_TIME: Partial<Record<AeProgressRow["state"], string>> = {
  done: "done",
  running: "running",
  needs_you: "needs you",
};

/** A child chat's own steps, read only while its row is folded open. */
function ChildSteps({ id, sessionId }: { id: string; sessionId: string }) {
  const { data: view, isPending } = useAeProgress(sessionId);
  const steps: AeProgressRow[] = !view ? [] : view.hasRecord ? aeProgressSteps(view) : view.rows;
  const more = view && !view.hasRecord ? view.hidden : 0;
  if (steps.length === 0) {
    return (
      <p id={id} className="col-span-3 pl-7 text-xs text-muted-foreground">
        {isPending ? "Loading steps" : "No steps to show"}
      </p>
    );
  }
  return (
    <ul id={id} className="col-span-3 pl-7">
      {steps.map((step, index) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- rows carry no id of their own
          key={index}
          className="grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2 py-0.5 text-xs"
        >
          <AeProgressMark state={step.state} className="size-2.5 text-[0px]" />
          <span
            title={step.name}
            className={cn(
              "min-w-0 truncate",
              step.state !== "running" && "text-muted-foreground",
              step.state === "dropped" && "line-through",
            )}
          >
            {step.name}
          </span>
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {SUB_TIME[step.state] ?? step.state}
          </span>
        </li>
      ))}
      {more > 0 && <li className="pl-5 text-xs text-muted-foreground">plus {more} more</li>}
    </ul>
  );
}

function StepRow({
  step,
  time,
  line,
}: {
  step: AeProgressRow;
  time: string;
  line: ReactNode | null;
}) {
  const [unfolded, setUnfolded] = useState(false);
  const childId = useId();
  const owner = aeProgressOwner(step.owner);
  const Chevron = unfolded ? ChevronDownIcon : ChevronRightIcon;
  const muted = step.state === "done" || step.state === "dropped" || step.state === "parked";
  return (
    <li className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2 py-1">
      <AeProgressMark state={step.state} />
      <span className="flex min-w-0 items-center gap-1">
        <span
          title={step.name}
          className={cn(
            "min-w-0 truncate",
            muted && "text-muted-foreground",
            step.state === "dropped" && "line-through",
          )}
        >
          {step.name}
        </span>
        {owner.kind === "session" && (
          <button
            type="button"
            aria-expanded={unfolded}
            aria-controls={unfolded ? childId : undefined}
            aria-label={`${unfolded ? "Hide" : "Show"} the steps of ${step.ownerLabel ?? "the child chat"}`}
            onClick={() => setUnfolded((was) => !was)}
            className="shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Chevron aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </span>
      <span
        className={cn(
          "text-xs whitespace-nowrap",
          step.state === "needs_you" ? "text-warning" : "text-muted-foreground",
        )}
      >
        {time}
      </span>
      {line}
      {unfolded && owner.kind === "session" && <ChildSteps id={childId} sessionId={owner.id} />}
    </li>
  );
}

function AskGroup({
  ask,
  index,
  view,
  nowMs,
}: {
  ask: AeProgressAsk;
  index: number;
  view: AeProgressView;
  nowMs: number;
}) {
  const steps: AeProgressCheckpoint[] = aeProgressSteps(view);
  return (
    <section className="mt-1 border-t border-border pt-2">
      <h3 className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2">
        <span className="col-span-2 flex items-center gap-2 text-[11.5px] font-normal tracking-wider whitespace-nowrap text-muted-foreground uppercase">
          {aeAskHeading(index, ask.at)}
          {index > 0 && ask.addedMin !== null && ask.addedMin > 0 && (
            <span className="rounded-full border border-warning px-1.5 leading-[18px] tracking-normal text-warning normal-case">
              +{Math.round(ask.addedMin)} min
            </span>
          )}
        </span>
        <span title={ask.title} className="min-w-0 truncate font-semibold">
          {ask.title}
        </span>
        <span className="text-xs font-normal whitespace-nowrap text-muted-foreground">
          {aeAskCounts(ask)}
        </span>
      </h3>
      <ul>
        {ask.checkpoints.map((step, position) => (
          <StepRow
            key={step.id || `step-${position}`}
            step={step}
            time={aeStepTime(step, view, nowMs)}
            line={ownerLine(step, aeStartsAfter(step, steps), nowMs)}
          />
        ))}
      </ul>
    </section>
  );
}

function Unplaced({ messages }: { messages: AeProgressUnplaced[] }) {
  if (messages.length === 0) return null;
  return (
    <ul aria-label="Messages not placed yet" className="mt-2 flex flex-col gap-1.5">
      {messages.map((message, index) => (
        <li
          key={message.id || `unplaced-${index}`}
          data-stale={message.stale}
          className={cn(
            "grid grid-cols-[18px_minmax(0,1fr)] items-center gap-x-2 rounded-lg border border-dashed px-2 py-1.5",
            message.stale ? "border-warning" : "border-border",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-4 rounded-full border-[1.5px] border-dashed",
              message.stale ? "border-warning" : "border-muted-foreground",
            )}
          />
          <span className={cn("min-w-0", message.stale && "text-warning")}>
            {aeUnplacedText(message.at)}
            {message.stale && <span className="sr-only">, overdue</span>}
          </span>
          <span
            title={message.text}
            className="col-start-2 min-w-0 truncate text-xs text-muted-foreground"
          >
            {message.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SheetBody({ view }: { view: AeProgressView }) {
  const nowMs = useNow();
  const unknown = aeUnknownFinishText(view);
  const finish = unknown === null ? aeFinishText(view) : null;
  const moved = aeMovedText(view);
  const { running } = view.counts;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 font-semibold">
          {view.hasRecord
            ? `${aeCountText(view)} done${running > 0 ? ` · ${running} running` : ""}`
            : "No plan yet"}
        </h2>
        {finish !== null && (
          <span
            className={cn(
              "text-xs whitespace-nowrap",
              view.waitsOnUser ? "text-warning" : "text-muted-foreground",
            )}
          >
            {finish}
          </span>
        )}
      </div>
      {unknown !== null && <p className="mt-1 text-xs text-muted-foreground">{unknown}</p>}
      {view.hasRecord ? (
        <>
          <AeProgressBar segments={aeProgressSegments(view)} className="mt-2 gap-[3px]" />
          {moved && <p className="mt-2 text-xs text-warning">{moved}</p>}
          {view.asks.map((ask, index) => (
            <AskGroup
              key={ask.id || `ask-${index}`}
              ask={ask}
              index={index}
              view={view}
              nowMs={nowMs}
            />
          ))}
        </>
      ) : (
        <>
          <ul className="mt-1">
            {view.rows.map((row, index) => (
              <StepRow
                // oxlint-disable-next-line react/no-array-index-key -- rows carry no id of their own
                key={index}
                step={row}
                time={aeStepTime(row, view, nowMs)}
                line={ownerLine(row, null, nowMs)}
              />
            ))}
          </ul>
          {view.hidden > 0 && (
            <p className="pl-6.5 text-xs text-muted-foreground">plus {view.hidden} more</p>
          )}
        </>
      )}
      <Unplaced messages={view.unplaced} />
    </>
  );
}

/** Must sit inside the track's `Popover`; opens upward at the track's width. */
export function AeProgressSheet({ view }: { view: AeProgressView }) {
  return (
    <PopoverContent
      side="top"
      align="start"
      sideOffset={6}
      collisionPadding={8}
      aria-label="Progress timeline"
      data-testid="ae-progress-sheet"
      tabIndex={-1}
      // Focus the sheet, so opening it does not ring the first fold button.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      className="block max-h-[min(60dvh,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain rounded-xl px-3.5 py-3 text-sm"
    >
      <SheetBody view={view} />
    </PopoverContent>
  );
}
