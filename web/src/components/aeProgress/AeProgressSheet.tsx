// The timeline in the action dock's tray: what is left, what waits on the
// user, one line per open ask, and what finished since the user last looked.

import { useId, useState, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon, RotateCwIcon } from "lucide-react";
import { useAeProgress } from "@/hooks/useAeProgress";
import { useAeProgressSeen } from "@/hooks/useAeProgressSeen";
import { aeOpenWaitingItem, aeWaitingForStep, useAeWaitingList } from "@/lib/aeWaitingCards";
import {
  aeAnswerStarts,
  aeAskFinish,
  aeAskLine,
  aeLeftText,
  aeBucketCounts,
  aeClock,
  aeCountText,
  aeDoneToday,
  aeFinishedAsks,
  aeFinishText,
  aeMachineFinishText,
  aeMachineUnknownText,
  aeMovedSince,
  aeMovedText,
  aeOnYou,
  aeOwnerRole,
  AE_PROGRESS_WARN_TEXT,
  aeProgressOwner,
  aeProgressSegments,
  aeProgressSteps,
  aeReachable,
  aeSinceLines,
  aeStartsAfter,
  aeStepTime,
  aeUnknownFinishText,
  aeUnplacedText,
  aeYourMoves,
  aeYourMoveTitle,
  type AeDoneStep,
  type AeProgressAsk,
  type AeProgressCheckpoint,
  type AeProgressRow,
  type AeProgressSeen,
  type AeProgressUnplaced,
  type AeProgressView,
} from "@/lib/aeProgress";
import { Link } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { AeProgressBar, AeProgressMark } from "./AeProgressMarks";

const SMALL = "col-span-2 col-start-2 flex min-w-0 gap-1 text-xs whitespace-nowrap";
const LINK = "shrink-0 text-foreground underline-offset-2 hover:underline";
const LABEL = "text-[11.5px] tracking-wider text-muted-foreground uppercase";
/** Past this many open asks, all but the first five fold away. */
const ASKS_SHOWN = 6;

/** The small line under a row, by who runs it. Null when there is nothing to say. */
function ownerLine(
  step: AeProgressRow,
  startsAfter: string | null,
  later = false,
): ReactNode | null {
  const owner = aeProgressOwner(step.owner);
  const parts: ReactNode[] = [];
  if (later) parts.push("you, later");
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
    parts.push(
      <span key="role" className="text-foreground/80">
        {aeOwnerRole(step.owner)}
      </span>,
    );
  } else if (owner.kind === "pr") {
    parts.push(
      <a key="pr" href={owner.url} target="_blank" rel="noreferrer" className={LINK}>
        PR #{owner.number}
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
  needs_you: "your step",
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
  later = false,
}: {
  step: AeProgressRow;
  time: string;
  line: ReactNode | null;
  /** The user's step, not reachable yet: drawn as a plain next step. */
  later?: boolean;
}) {
  const [unfolded, setUnfolded] = useState(false);
  const childId = useId();
  const owner = aeProgressOwner(step.owner);
  const Chevron = unfolded ? ChevronDownIcon : ChevronRightIcon;
  const muted = step.state === "done" || step.state === "dropped" || step.state === "parked";
  const yours = aeOnYou(step) && !muted && !later;
  return (
    <li className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2 py-1">
      <AeProgressMark state={step.state} you={yours} />
      <span className={cn("flex min-w-0 items-center gap-1", !time && "col-span-2")}>
        {yours && (
          <span
            className={cn(
              "shrink-0 rounded-[5px] border border-warning px-1 text-[10px] leading-[15px] font-bold tracking-wider",
              AE_PROGRESS_WARN_TEXT,
            )}
          >
            YOU
          </span>
        )}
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
      {/* One minimum width, so the times line up as a column; only the running one has colour. */}
      {time && (
        <span
          data-testid="ae-progress-time"
          className={cn(
            "min-w-16 text-right text-xs whitespace-nowrap tabular-nums",
            step.state === "running"
              ? "font-medium text-brand-accent"
              : step.state === "next" || step.state === "needs_you"
                ? "text-muted-foreground/70"
                : "text-muted-foreground",
          )}
        >
          {time}
        </span>
      )}
      {line}
      {unfolded && owner.kind === "session" && <ChildSteps id={childId} sessionId={owner.id} />}
    </li>
  );
}

/** The blue band on top: what happened since the user last opened this timeline. */
function SinceBand({ seen, nowMs }: { seen: AeProgressSeen | null; nowMs: number }) {
  const lines = aeSinceLines(seen?.since ?? null);
  if (lines.length === 0) return null;
  const when = seen?.since?.from ?? null;
  return (
    <section
      aria-label="Since you looked"
      data-testid="ae-progress-since"
      className="mt-1 mb-2.5 rounded-xl border border-info/35 bg-info/10 px-[11px] py-2 text-[13px]"
    >
      <p className={cn(LABEL, "mb-0.5 font-normal text-info")}>
        {when === null
          ? "Since you last looked"
          : `Since you looked at ${aeClock(when, undefined, nowMs)}`}
      </p>
      <ul>
        {lines.map((line, index) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- a fixed order, rebuilt whole
            key={index}
            className={cn(
              "flex items-baseline gap-2 py-px",
              line.kind === "moved" && "text-muted-foreground",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "w-3 shrink-0 text-center",
                line.kind === "done" && "text-success",
                line.kind === "asks" && AE_PROGRESS_WARN_TEXT,
                line.kind === "more" && "text-success",
              )}
            >
              {line.kind === "asks" ? (
                "+"
              ) : line.kind === "moved" ? (
                <RotateCwIcon className="inline size-3" />
              ) : (
                "✓"
              )}
            </span>
            <span className="min-w-0 break-words">{line.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "15 left", "10 done today", the buckets and the sorted bar. */
function PlanHeader({ view, nowMs }: { view: AeProgressView; nowMs: number }) {
  const plan = view.plan!;
  const done = aeDoneToday(view, nowMs).length;
  const { running, onYou, waiting } = aeBucketCounts(plan);
  const parts: ReactNode[] = [];
  if (running > 0) parts.push(<span className="text-brand-accent">{running} running</span>);
  if (onYou > 0) parts.push(<span className={AE_PROGRESS_WARN_TEXT}>{onYou} on you</span>);
  if (waiting > 0) parts.push(`${waiting} waiting to start`);
  return (
    <>
      <div className="mt-1.5 flex items-baseline justify-between gap-2.5">
        <h3 className="text-[22px] leading-tight font-bold tracking-tight">
          {aeLeftText(plan.left)}
        </h3>
        {done > 0 && (
          <span className="text-xs whitespace-nowrap text-success">{done} done today</span>
        )}
      </div>
      {parts.length > 0 && (
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
          {parts.map((part, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a fixed order, rebuilt whole
            <span key={index}>
              {index > 0 && " · "}
              {part}
            </span>
          ))}
        </p>
      )}
      <AeProgressBar segments={aeProgressSegments(view, nowMs)} className="mt-2.5" />
    </>
  );
}

/** The header an older server's view gets: done of total, and the one finish. */
function OldHeader({ view, nowMs }: { view: AeProgressView; nowMs: number }) {
  const unknown = aeUnknownFinishText(view, nowMs);
  const finish = unknown === null ? aeFinishText(view, undefined, nowMs) : null;
  const moved = aeMovedText(view);
  const { running } = view.counts;
  return (
    <>
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 font-semibold">
          {`${aeCountText(view)} done${running > 0 ? ` · ${running} running` : ""}`}
        </h3>
        {finish !== null && (
          <span className="text-xs whitespace-nowrap text-muted-foreground">{finish}</span>
        )}
      </div>
      {unknown !== null && <p className="mt-1 text-xs text-muted-foreground">{unknown}</p>}
      <AeProgressBar segments={aeProgressSegments(view, nowMs)} className="mt-2 gap-[3px]" />
      {moved && <p className={cn("mt-2 text-xs", AE_PROGRESS_WARN_TEXT)}>{moved}</p>}
    </>
  );
}

const LINE = "flex items-baseline justify-between gap-2.5";

/** When the machine work is done, what then waits on the user, and how far it moved. */
function MachineFinish({
  view,
  seen,
  nowMs,
}: {
  view: AeProgressView;
  seen: AeProgressSeen | null;
  nowMs: number;
}) {
  const plan = view.plan!;
  const finish = aeMachineFinishText(view, undefined, nowMs);
  // A newer server counts the unmeasured steps; an older one names the first.
  const unknown =
    plan.machineUnknown !== null
      ? aeMachineUnknownText(plan)
      : finish === "unknown"
        ? aeUnknownFinishText(view, nowMs)
        : null;
  const starts = aeAnswerStarts(view, nowMs);
  const moved = aeMovedSince(seen, undefined, nowMs);
  if (finish === null && plan.onYouAfter === 0 && moved === null) return null;
  return (
    <section
      aria-label="Machine finish"
      data-testid="ae-progress-machine"
      className="mt-2.5 px-1.5 py-1"
    >
      <div className={LINE}>
        <span>{finish === null ? "Machine work is done" : "Machine work done"}</span>
        {finish !== null && (
          <span
            className={cn("whitespace-nowrap", finish !== "unknown" && "text-[15px] font-semibold")}
          >
            {finish}
          </span>
        )}
      </div>
      {unknown !== null && unknown !== "Finish unknown" && (
        <p className="text-[12.5px] text-muted-foreground">{unknown}</p>
      )}
      {plan.onYouAfter > 0 && (
        <div className={cn(LINE, "text-[12.5px] text-muted-foreground")}>
          <span className="min-w-0">
            Then <span className={AE_PROGRESS_WARN_TEXT}>{plan.onYouAfter} wait on you</span>
            {starts !== null && "; each answer starts its next step"}
          </span>
          {starts !== null && <span className="whitespace-nowrap">{starts}</span>}
        </div>
      )}
      {moved !== null && (
        <div className={cn(LINE, "mt-0.5 text-[12.5px] text-muted-foreground")}>
          <span>{moved.label}</span>
          <span className={cn("whitespace-nowrap", AE_PROGRESS_WARN_TEXT)}>{moved.by}</span>
        </div>
      )}
    </section>
  );
}

/** The amber strip: the waits on the user that can be answered now. */
function YourMove({
  view,
  nowMs,
  sessionId,
}: {
  view: AeProgressView;
  nowMs: number;
  sessionId?: string | null;
}) {
  const moves = aeYourMoves(view);
  // A row whose question card or step is in the waiting list opens it in the strip's panel.
  const waiting = useAeWaitingList(moves.length > 0 && Boolean(sessionId)).data?.items;
  if (moves.length === 0) return null;
  const plan = view.plan!;
  return (
    <section
      aria-label="Your move"
      data-testid="ae-progress-your-move"
      className="mt-2.5 mb-1 rounded-xl border border-warning/40 bg-warning/[0.08] px-[11px] py-[7px]"
    >
      <h3 className={cn(LABEL, "mb-0.5 font-normal", AE_PROGRESS_WARN_TEXT)}>
        {aeYourMoveTitle(Math.max(plan.onYou, moves.length))}
      </h3>
      <ul>
        {moves.map((step, index) => {
          const item = aeWaitingForStep(waiting, sessionId, step);
          const line = (
            <>
              <span title={step.name} className="min-w-0 truncate">
                {step.name}
              </span>
              {step.waitingSince !== null && (
                <span className={cn("shrink-0 whitespace-nowrap", AE_PROGRESS_WARN_TEXT)}>
                  since {aeClock(step.waitingSince, undefined, nowMs)}
                </span>
              )}
            </>
          );
          return (
            <li key={step.id || `move-${index}`} className="py-0.5 text-[13px]">
              {item ? (
                <button
                  type="button"
                  className="flex w-full cursor-pointer justify-between gap-2 text-left hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  onClick={() => aeOpenWaitingItem(item.id)}
                  data-testid="ae-progress-move-open"
                >
                  {line}
                </button>
              ) : (
                <div className="flex justify-between gap-2">{line}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One open ask: title, mini bar, "n of m · what runs"; a tap unfolds its open steps. */
function AskRow({
  ask,
  steps,
  nowMs,
  defaultOpen,
}: {
  ask: AeProgressAsk;
  steps: AeProgressCheckpoint[];
  nowMs: number;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const stepsId = useId();
  const line = aeAskLine(ask, steps);
  const finish = aeAskFinish(ask, line, undefined, nowMs);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <li
      data-testid="ae-progress-ask"
      className={cn(
        "border-t border-border/60 py-[7px]",
        open && "-mx-2 rounded-[10px] border-transparent bg-foreground/[0.03] px-2",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? stepsId : undefined}
        onClick={() => setOpen((was) => !was)}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-px rounded text-left focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span title={ask.title} className="min-w-0 truncate font-semibold">
          {ask.title}
        </span>
        <span
          className={cn(
            "flex items-center gap-1 text-xs whitespace-nowrap",
            finish?.yours ? AE_PROGRESS_WARN_TEXT : "text-muted-foreground",
          )}
        >
          {finish?.text}
          <Chevron aria-hidden="true" className="size-3 text-muted-foreground" />
        </span>
        <span className="col-span-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AeProgressBar
            segments={line.segments}
            testId="ae-progress-ask-bar"
            className={cn(
              "max-w-[min(30%,120px)] shrink-0 [&>span]:h-[5px] [&>span]:w-[9px] [&>span]:flex-initial [&>span]:rounded-xs",
              line.segments.length > 20 && "gap-px",
            )}
          />
          <span className="min-w-0 truncate">
            {`${line.done} of ${line.total}`}
            {line.doing && ` · ${line.doing}`}
          </span>
        </span>
      </button>
      {open && (
        <ul id={stepsId} className="pt-1 pl-0.5">
          {ask.checkpoints
            .filter((step) => step.state !== "done")
            .map((step, position) => {
              const later = aeOnYou(step) && !aeReachable(step, steps);
              return (
                <StepRow
                  key={step.id || `step-${position}`}
                  step={step}
                  time={aeStepTime(step, nowMs)}
                  line={ownerLine(step, aeStartsAfter(step, steps), later)}
                  later={later}
                />
              );
            })}
        </ul>
      )}
    </li>
  );
}

function FinishedList({ id, done, nowMs }: { id: string; done: AeDoneStep[]; nowMs: number }) {
  return (
    <ul id={id} aria-label="Finished today" className="pb-1">
      {done.map((step, index) => (
        <li
          key={step.id || `done-${index}`}
          className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2 py-1"
        >
          <AeProgressMark state="done" />
          <span title={step.name} className="min-w-0 truncate text-muted-foreground">
            {step.name}
          </span>
          <span className="text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {step.endedAt === null ? "" : aeClock(step.endedAt, undefined, nowMs)}
          </span>
          {step.askTitle && (
            <span className="col-span-2 col-start-2 min-w-0 truncate text-xs text-muted-foreground">
              {step.askTitle}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The open asks, a row each; past six, five show and the rest fold with what finished today. */
function Asks({ view, nowMs }: { view: AeProgressView; nowMs: number }) {
  const [unfolded, setUnfolded] = useState(false);
  const listId = useId();
  const steps = aeProgressSteps(view);
  const open = view.asks.filter((ask) => aeAskLine(ask, steps).open);
  const shown = open.length > ASKS_SHOWN && !unfolded ? open.slice(0, ASKS_SHOWN - 1) : open;
  const more = open.length - shown.length;
  const done = aeDoneToday(view, nowMs);
  const finishedAsks = aeFinishedAsks(view, done);
  // The first ask with a running step opens on its own.
  const [running] = useState(() => open.find((ask) => aeAskLine(ask, steps).running)?.id ?? null);
  const asks = (n: number) => `${n} ${n === 1 ? "ask" : "asks"}`;
  const summary =
    more > 0
      ? `+${more} more open ${more === 1 ? "ask" : "asks"}${finishedAsks > 0 ? ` · ✓ ${finishedAsks} finished today` : ""}`
      : done.length > 0
        ? `✓ Finished today · ${done.length} ${done.length === 1 ? "step" : "steps"}${finishedAsks > 0 ? `, ${asks(finishedAsks)}` : ""}`
        : null;
  return (
    <>
      <ul className={cn(!view.plan && "mt-1")}>
        {shown.map((ask, index) => (
          <AskRow
            key={ask.id || `ask-${index}`}
            ask={ask}
            steps={steps}
            nowMs={nowMs}
            defaultOpen={ask.id !== "" && ask.id === running}
          />
        ))}
      </ul>
      {(summary !== null || unfolded) && (
        <button
          type="button"
          aria-expanded={unfolded}
          aria-controls={unfolded && done.length > 0 ? listId : undefined}
          data-testid="ae-progress-fold"
          onClick={() => setUnfolded((was) => !was)}
          className="flex w-full items-center justify-between gap-2 rounded border-t border-border/60 pt-[7px] pb-0.5 text-left text-[13px] text-foreground/70 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 truncate">
            {unfolded ? (done.length > 0 ? "Finished today" : "Fewer asks") : summary}
          </span>
          <span className="shrink-0 text-muted-foreground">{unfolded ? "hide ‹" : "show ›"}</span>
        </button>
      )}
      {unfolded && done.length > 0 && <FinishedList id={listId} done={done} nowMs={nowMs} />}
    </>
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
          <span className={cn("min-w-0", message.stale && AE_PROGRESS_WARN_TEXT)}>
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

/** Draws a view that has a record (`aeProgressShows`). */
export function AeProgressSheet({
  view,
  nowMs,
  sessionId,
  heading,
}: {
  view: AeProgressView;
  nowMs: number;
  /** The chat whose timeline this is: opening it records a look. */
  sessionId?: string | null;
  /** The tray's own heading: under the since band, above the rest. */
  heading?: ReactNode;
}) {
  const seen = useAeProgressSeen(view.plan ? sessionId : null);
  return (
    <div
      role="region"
      aria-label="Progress timeline"
      data-testid="ae-progress-sheet"
      className="pb-2 text-sm"
    >
      {view.plan && <SinceBand seen={seen} nowMs={nowMs} />}
      {heading}
      {view.plan ? (
        <>
          <PlanHeader view={view} nowMs={nowMs} />
          <MachineFinish view={view} seen={seen} nowMs={nowMs} />
          <YourMove view={view} nowMs={nowMs} sessionId={sessionId} />
        </>
      ) : (
        <OldHeader view={view} nowMs={nowMs} />
      )}
      <Asks view={view} nowMs={nowMs} />
      <Unplaced messages={view.unplaced} />
    </div>
  );
}
