// The master chat's slim side panel (omnigent-ae, 2026-12-03): the mode switch, the deploy
// line, wake-ups and this chat's running cost. The rail shows only this section beside the
// master chat and never beside any other chat (aeRailSectionsFor).

import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { aeLiveClock, useAeLiveCard } from "@/lib/aeMasterLive";
import {
  AE_AWAY_MAX_HOURS,
  AE_AWAY_MAY,
  AE_AWAY_NEVER,
  AE_MASTER_MODE_HINTS,
  AE_MASTER_MODE_LABELS,
  AE_MASTER_MODES,
  type AeMasterMode,
  aeAwayClock,
  aeAwayDay,
  aeAwayEndFrom,
  aeAwayReturns,
  aeAwayWhen,
  aeDeployUnknown,
  useAeMasterMode,
  useSetAeMasterMode,
} from "@/lib/aeMasterMode";
import { formatNextRun, isAeCheckin, schedulesForSession } from "@/lib/aeRailScheduled";
import { type AeRailSectionProps, useAeRailSectionActive } from "@/lib/aeSessionRail";
import { listScheduledTasks, type ScheduledTask } from "@/lib/scheduledTasksApi";
import type { ModelUsage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";
import { formatTokens } from "../AePlanLimits";
import { AeRailSection } from "./AeRailSection";
import { AeRailMuted } from "./aeRailUi";

const NO_IDS: ReadonlySet<string> = new Set();
const AE_RAIL_MASTER_SCHEDULED_KEY = ["ae-rail", "master", "scheduled-tasks"] as const;
const AWAY_DEFAULT_END = "08:00";

/** One labelled group: the label column, then its content and helper line. */
function Group({
  label,
  hint,
  children,
  testId,
  stacked = false,
}: {
  label: string;
  hint: string;
  children: ReactNode;
  testId: string;
  /** The label above the content (the mode switch needs the full width). */
  stacked?: boolean;
}) {
  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-testid={testId}
      role="group"
      aria-label={label}
    >
      <div className={cn("flex min-w-0 gap-2", stacked ? "flex-col" : "items-baseline")}>
        <span className="w-24 shrink-0 text-xs font-medium text-muted-foreground" title={hint}>
          {label}
        </span>
        <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{children}</div>
      </div>
      <AeRailMuted className="py-0">{hint}</AeRailMuted>
    </div>
  );
}

function ModeSwitch({ sessionId }: { sessionId: string }) {
  const query = useAeMasterMode(true);
  const setMode = useSetAeMasterMode();
  const [handingOver, setHandingOver] = useState(false);
  const [endAt, setEndAt] = useState(AWAY_DEFAULT_END);
  const radios = useRef(new Map<AeMasterMode, HTMLButtonElement | null>());
  const state = query.data;
  if (query.isLoading) return <AeRailMuted>Loading…</AeRailMuted>;
  if (query.error) {
    return <AeRailMuted className="text-destructive">{query.error.message}</AeRailMuted>;
  }
  if (!state) return <AeRailMuted>This server has no modes yet.</AeRailMuted>;

  const pick = (mode: AeMasterMode) => {
    if (mode === "away") {
      // Opening the hand-over never sets Away; it clears an earlier attempt's error.
      setMode.reset();
      setHandingOver(true);
      return;
    }
    setHandingOver(false);
    setMode.mutate({ mode, awayUntil: null });
  };
  const handOver = () => {
    const until = aeAwayEndFrom(endAt, new Date());
    if (until === null) return;
    setMode.mutate({ mode: "away", awayUntil: until }, { onSuccess: () => setHandingOver(false) });
  };
  const awayOff = !state.awayAvailable;
  const awayOffHint =
    "Away needs the browser sign-in check, which is not installed here. Use Steer.";
  // The pill stays on the server's mode; an Away still being confirmed is only outlined.
  const current = handingOver ? "away" : state.mode;
  const inAway = state.mode === "away";
  const back = AE_MASTER_MODE_LABELS[state.previous ?? "ask"];
  const hint =
    inAway && state.awayUntil !== null && !handingOver
      ? `Away until ${aeAwayWhen(state.awayUntil, new Date())} · ${state.merges} of ${state.mergeCap} merges used. Ends early when you write here. Then back to ${back}.`
      : AE_MASTER_MODE_HINTS[current];
  const isDisabled = (mode: AeMasterMode) => setMode.isPending || (mode === "away" && awayOff);
  // WAI-ARIA radio group: one Tab stop on the checked mode; arrow keys move and select.
  const move = (from: AeMasterMode, step: 1 | -1) => {
    const n = AE_MASTER_MODES.length;
    let i = AE_MASTER_MODES.indexOf(from);
    for (let tries = 0; tries < n - 1; tries++) {
      i = (i + step + n) % n;
      const next = AE_MASTER_MODES[i];
      if (isDisabled(next)) continue;
      radios.current.get(next)?.focus();
      if (next !== current) pick(next);
      return;
    }
  };
  const endPreview = handingOver ? aeAwayEndFrom(endAt, new Date()) : null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        role="radiogroup"
        aria-label="Master chat mode"
        className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5"
        data-session={sessionId}
      >
        {AE_MASTER_MODES.map((mode) => {
          const disabled = isDisabled(mode);
          const pending = handingOver && mode === "away" && !inAway;
          const checked = state.mode === mode;
          return (
            <button
              key={mode}
              ref={(element) => {
                radios.current.set(mode, element);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={current === mode ? 0 : -1}
              disabled={disabled}
              title={mode === "away" && awayOff ? awayOffHint : AE_MASTER_MODE_HINTS[mode]}
              data-ae-mode={mode}
              data-ae-pending={pending || undefined}
              onClick={() => pick(mode)}
              onKeyDown={(event) => {
                const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
                const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
                if (!forward && !backward) return;
                event.preventDefault();
                move(mode, forward ? 1 : -1);
              }}
              className={cn(
                "min-h-7 truncate rounded-md px-2 text-xs font-medium text-foreground",
                checked ? "bg-background shadow-sm" : "hover:bg-background/60",
                pending && "ring-1 ring-inset ring-foreground/40",
                disabled && "cursor-not-allowed opacity-50",
              )}
            >
              {AE_MASTER_MODE_LABELS[mode]}
            </button>
          );
        })}
      </div>
      <AeRailMuted className="py-0" data-testid="ae-rail-master-mode-hint">
        {awayOff && current !== "away" ? `${hint} ${awayOffHint}` : hint}
      </AeRailMuted>
      {handingOver && (
        <div
          className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2"
          data-testid="ae-rail-master-handover"
        >
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
            <span>{inAway ? "Change the end time to" : "Hand over until"}</span>
            <Input
              type="time"
              value={endAt}
              onChange={(e) => setEndAt(e.target.value)}
              aria-label="Away ends at"
              title={`Away ends at this time, at most ${AE_AWAY_MAX_HOURS} hours from now.`}
              className="h-7 w-32"
            />
          </label>
          {endPreview !== null && (
            <AeRailMuted className="py-0" data-testid="ae-rail-master-handover-end">
              {`Ends ${aeAwayDay(endPreview, new Date()) || "today"} at ${aeAwayClock(endPreview)}.`}
            </AeRailMuted>
          )}
          <AeRailMuted className="py-0">
            {`Away ends at a time you set (${AE_AWAY_MAX_HOURS} hours at most), or when you write here.`}
          </AeRailMuted>
          <AeRailMuted className="py-0" data-testid="ae-rail-master-handover-returns">
            {aeAwayReturns(state.mode === "away" ? (state.previous ?? "ask") : state.mode)}
          </AeRailMuted>
          <p className="text-xs">{AE_AWAY_MAY}</p>
          <p className="text-xs">{AE_AWAY_NEVER}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={handOver} disabled={setMode.isPending}>
              {inAway ? "Change" : "Hand over"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => pick("steer")}
              disabled={setMode.isPending}
              title={AE_MASTER_MODE_HINTS.steer}
            >
              Steer only
            </Button>
          </div>
        </div>
      )}
      {setMode.error && (
        <AeRailMuted className="py-0 text-destructive">{setMode.error.message}</AeRailMuted>
      )}
    </div>
  );
}

function DeployLine({ sessionId }: { sessionId: string }) {
  const { data, error } = useAeLiveCard(sessionId);
  if (error) return <span className="text-destructive">Could not read the deploy state.</span>;
  if (!data) return <span className="text-muted-foreground">Reading…</span>;
  const { deploy } = data;
  // A failed read is never shown as "Not held" or zero waiting.
  const unknown = aeDeployUnknown(data.sources);
  const waiting = deploy.merged.length + deploy.mergedMore;
  const head = unknown.hold
    ? "Hold unknown"
    : deploy.held
      ? `Held${deploy.until ? ` to ${aeLiveClock(deploy.until) ?? deploy.until}` : ""}`
      : deploy.running
        ? `${deploy.running} running`
        : "Not held";
  const tail = unknown.merged
    ? "merged waiting unknown"
    : waiting > 0
      ? `${waiting} merged waiting`
      : null;
  const line = tail ? `${head} · ${tail}` : head;
  if (!unknown.hold && !unknown.merged) return <span>{line}</span>;
  return (
    <span data-testid="ae-rail-master-deploy-unknown">
      {line}
      <span className="block text-xs text-muted-foreground">
        {`Read failed: ${data.sources.join("; ")}`}
      </span>
    </span>
  );
}

function WakeLine({ sessionId, wakesToday }: { sessionId: string; wakesToday: number | null }) {
  const query = useQuery<ScheduledTask[]>({
    queryKey: AE_RAIL_MASTER_SCHEDULED_KEY,
    queryFn: listScheduledTasks,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
  if (query.error) return <span className="text-destructive">Could not read the check-ins.</span>;
  const checkin = (query.data ? schedulesForSession(query.data, sessionId, NO_IDS) : []).find(
    (task) => isAeCheckin(task) && task.state === "active",
  );
  const next = checkin?.nextRunAt ? new Date(checkin.nextRunAt) : null;
  const parts = [
    !query.data
      ? "Reading…"
      : next && !Number.isNaN(next.getTime())
        ? `Next check ${formatNextRun(next, new Date())}`
        : "No check-in scheduled",
  ];
  if (wakesToday !== null) {
    parts.push(`${wakesToday} check-in${wakesToday === 1 ? "" : "s"} today`);
  }
  // One part per line: "Next check tomorrow 12:06 AM" is wider than the rail's value column.
  return (
    <span className="flex min-w-0 flex-col">
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </span>
  );
}

/** Parts joined by " · ", each kept whole on one line. */
function Parts({ parts }: { parts: string[] }) {
  return (
    <span>
      {parts.map((part, i) => (
        <Fragment key={part}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap">{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Tokens over every model this chat and its helpers used; null when any is unknown. */
export function runningTokens(byModel: Record<string, ModelUsage> | null): number | null {
  const models = Object.values(byModel ?? {});
  if (models.length === 0) return null;
  let total = 0;
  for (const m of models) {
    if (m.totalTokens == null) return null;
    total += m.totalTokens;
  }
  return total;
}

function CostLine({ sessionId }: { sessionId: string }) {
  const own = useChatStore((s) => s.conversationId === sessionId);
  const byModel = useChatStore((s) => s.sessionUsageByModel);
  const cost = useChatStore((s) => s.sessionCostUsd);
  const used = useChatStore((s) => s.tokensUsed);
  const size = useChatStore((s) => s.contextWindow);
  if (!own) return <span className="text-muted-foreground">Not read yet</span>;
  const parts: string[] = [];
  const tokens = runningTokens(byModel);
  parts.push(
    tokens === null ? "Running total unknown" : `Running total ${formatTokens(tokens)} tokens`,
  );
  if (cost != null) parts.push(`$${cost.toFixed(2)}`);
  if (used != null && size) parts.push(`context ${Math.round((used / size) * 100)}% used`);
  return <Parts parts={parts} />;
}

export function AeRailMaster({ sessionId }: AeRailSectionProps) {
  const active = useAeRailSectionActive("master");
  const mode = useAeMasterMode(active);
  const summary = mode.data ? AE_MASTER_MODE_LABELS[mode.data.mode] : undefined;
  return (
    <AeRailSection id="master" summary={summary}>
      <div className="flex min-w-0 flex-col gap-3" data-testid="ae-rail-master">
        <Group
          label="Mode"
          hint="Only your click changes the mode; the master chat cannot."
          testId="ae-rail-master-mode"
          stacked
        >
          <ModeSwitch sessionId={sessionId} />
        </Group>
        <Group
          label="Deploy"
          hint="The deploy hold and merged work waiting to ship. No mode lets the master chat hold or deploy."
          testId="ae-rail-master-deploy"
        >
          <DeployLine sessionId={sessionId} />
        </Group>
        <Group
          label="Check-ins"
          hint="When the next check-in is due, and how many ran today; quiet hours are skipped."
          testId="ae-rail-master-wakes"
        >
          <WakeLine sessionId={sessionId} wakesToday={mode.data ? mode.data.wakesToday : null} />
        </Group>
        <Group
          label="This chat's cost"
          hint="A running total since this chat began, with its helpers; not today's spend."
          testId="ae-rail-master-cost"
        >
          <CostLine sessionId={sessionId} />
        </Group>
      </div>
    </AeRailSection>
  );
}
