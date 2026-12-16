// The rail's Scheduled section: the scheduled tasks aimed at this session
// (the check-in that names it, and any it created), each with Pause or
// Resume, over a line that says what is still running before it is closed.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SCHEDULED_TASKS_KEY, useUpdateScheduledTask } from "@/hooks/useScheduledTasks";
import { useChildSessions } from "@/hooks/useChildSessions";
import { useActiveRootSessionId } from "@/hooks/useSession";
import {
  beforeClosingLine,
  createdScheduleIds,
  isAeCheckin,
  scheduleTitle,
  scheduleWhen,
  schedulesForSession,
} from "@/lib/aeRailScheduled";
import {
  AE_WAKEUPS_POLL_MS,
  AE_WAKEUP_CANCELLED_TEXT,
  AE_WAKEUP_POSTING_TEXT,
  type AeWakeup,
  aeWakeupsKey,
  cancelAeWakeup,
  listAeWakeups,
  wakeupWhen,
} from "@/lib/aeWakeups";
import { type AeRailSectionProps, useAeRailSectionActive } from "@/lib/aeSessionRail";
import { listScheduledTasks, type ScheduledTask } from "@/lib/scheduledTasksApi";
import { ApiError } from "@/lib/sessionsApi";
import { splitAgentSections } from "@/shell/aeAgentsPaneModel";
import { AeRailSection } from "./AeRailSection";
import { useAeRailLoadedBlocks } from "./aeRailSessionData";
import { AeRailIcon, AeRailMuted } from "./aeRailUi";

/** The section's own list, apart from the Tasks page's polled one (see useScheduledTasks). */
export const AE_RAIL_SCHEDULED_KEY = ["ae-rail", "scheduled-tasks"] as const;
const NO_IDS: ReadonlySet<string> = new Set();

export function AeRailScheduled({ sessionId }: AeRailSectionProps) {
  const active = useAeRailSectionActive("scheduled");
  const loaded = useAeRailLoadedBlocks(sessionId);
  const query = useQuery<ScheduledTask[]>({
    queryKey: AE_RAIL_SCHEDULED_KEY,
    queryFn: listScheduledTasks,
    enabled: active,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
  const wakeQuery = useQuery<AeWakeup[]>({
    queryKey: aeWakeupsKey(sessionId),
    queryFn: () => listAeWakeups(sessionId),
    enabled: active,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    // Always re-read while the section is open: a chat can set a wake-up at any time.
    refetchInterval: AE_WAKEUPS_POLL_MS,
  });
  const wakes = wakeQuery.data ?? [];
  const pendingWakes = wakes.filter((w) => w.state === "pending" || w.state === "posting");
  const settledWakes = wakes.filter((w) => w.state === "cancelled" || w.state === "failed");
  const created = loaded ? createdScheduleIds(loaded.blocks) : NO_IDS;
  const rows = query.data ? schedulesForSession(query.data, sessionId, created) : [];
  const activeCount = rows.filter((task) => task.state === "active").length + pendingWakes.length;
  return (
    <AeRailSection id="scheduled" summary={activeCount > 0 ? `${activeCount} active` : undefined}>
      <AeScheduledBody
        sessionId={sessionId}
        active={active}
        rows={rows}
        pendingWakes={pendingWakes}
        settledWakes={settledWakes}
        wakeError={wakeQuery.error}
        activeCount={activeCount}
        loading={
          (query.isPending && query.fetchStatus !== "idle") ||
          (wakeQuery.isPending && wakeQuery.fetchStatus !== "idle")
        }
        error={query.error}
      />
    </AeRailSection>
  );
}

function AeScheduledBody({
  sessionId,
  active,
  rows,
  pendingWakes,
  settledWakes,
  wakeError,
  activeCount,
  loading,
  error,
}: {
  sessionId: string;
  active: boolean;
  rows: ScheduledTask[];
  pendingWakes: AeWakeup[];
  settledWakes: AeWakeup[];
  wakeError: Error | null;
  activeCount: number;
  loading: boolean;
  error: Error | null;
}) {
  const root = useActiveRootSessionId(sessionId) ?? sessionId;
  const { children } = useChildSessions(active ? root : null);
  const running = splitAgentSections(children, null).running.length;
  const now = new Date();
  const checkins = rows.filter(isAeCheckin);
  const others = rows.filter((task) => !isAeCheckin(task));
  const shown = rows.length + pendingWakes.length + settledWakes.length;
  return (
    <div className="text-sm">
      {error && shown === 0 ? (
        <AeRailMuted className="text-destructive">
          Could not read the scheduled tasks: {error.message}. It retries when this section opens or
          the tab regains focus.
        </AeRailMuted>
      ) : loading && shown === 0 ? (
        <AeRailMuted>Reading the scheduled tasks…</AeRailMuted>
      ) : shown === 0 && !wakeError ? (
        <AeRailMuted>Nothing scheduled for this session.</AeRailMuted>
      ) : (
        <>
          {checkins.map((task) => (
            <AeScheduleRow key={task.id} task={task} now={now} />
          ))}
          {pendingWakes.map((wake) => (
            <AeWakeupRow key={wake.id} wake={wake} sessionId={sessionId} now={now} />
          ))}
          {others.map((task) => (
            <AeScheduleRow key={task.id} task={task} now={now} />
          ))}
          {settledWakes.map((wake) => (
            <AeWakeupRow key={wake.id} wake={wake} sessionId={sessionId} now={now} />
          ))}
        </>
      )}
      {wakeError && (
        <AeRailMuted className="text-destructive">
          Could not read the one-time wake-ups: {wakeError.message}.
        </AeRailMuted>
      )}
      {(shown > 0 || running > 0) && (
        <div className="mt-2 flex items-start gap-1.5 border-t border-border pt-2 text-xs text-muted-foreground">
          <AeRailIcon name="info" className="mt-px size-3.5" />
          <span>{beforeClosingLine(activeCount, running)}</span>
        </div>
      )}
    </div>
  );
}

function AeScheduleRow({ task, now }: { task: ScheduledTask; now: Date }) {
  const update = useUpdateScheduledTask();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const paused = task.state === "paused";
  const action = paused ? "Resume" : "Pause";
  const toggle = () => {
    setError(null);
    update.mutate(
      { id: task.id, input: { state: paused ? "active" : "paused" } },
      {
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: AE_RAIL_SCHEDULED_KEY });
          void queryClient.invalidateQueries({ queryKey: SCHEDULED_TASKS_KEY });
        },
        onError: (err) =>
          setError(
            `Could not ${action.toLowerCase()} it: ${err.message}. ` +
              `Try again, or change it on the Scheduled Tasks page.`,
          ),
      },
    );
  };
  return (
    <div data-testid="ae-schedule-row" className="py-1">
      <div className="flex items-start gap-2">
        <AeRailIcon
          name={isAeCheckin(task) ? "alarm" : "clock"}
          className="mt-0.5 text-muted-foreground"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate" title={task.prompt}>
            {scheduleTitle(task)}
          </div>
          <div className="truncate text-xs text-muted-foreground">{scheduleWhen(task, now)}</div>
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={update.isPending}
          aria-label={`${action} ${scheduleTitle(task)}`}
          className="flex min-h-7 shrink-0 items-center gap-1 self-center rounded-md border border-border bg-muted px-2 text-xs hover:bg-muted/70 disabled:cursor-wait disabled:opacity-60"
        >
          <AeRailIcon name={paused ? "play" : "pause"} className="size-3.5" />
          {action}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 ml-6 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function AeWakeupRow({ wake, sessionId, now }: { wake: AeWakeup; sessionId: string; now: Date }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (wake.state === "cancelled") {
    return (
      <div data-testid="ae-wakeup-row" className="py-1">
        <AeRailMuted>{AE_WAKEUP_CANCELLED_TEXT}</AeRailMuted>
      </div>
    );
  }
  if (wake.state === "failed") {
    return (
      <div data-testid="ae-wakeup-row" className="py-1">
        <AeRailMuted>
          Did not fire: {(wake.reason ?? "no reason was recorded").replace(/\.$/, "")}.
        </AeRailMuted>
      </div>
    );
  }
  const cancel = () => {
    setError(null);
    setBusy(true);
    cancelAeWakeup(wake.id)
      .then(() => {
        // The server confirmed it: show that now, so a failed re-read cannot bring Cancel back.
        queryClient.setQueryData<AeWakeup[]>(aeWakeupsKey(sessionId), (old) =>
          old?.map((w) => (w.id === wake.id ? { ...w, state: "cancelled" } : w)),
        );
        return queryClient.invalidateQueries({ queryKey: aeWakeupsKey(sessionId) });
      })
      .catch((err: Error) => {
        // A 404 or 409 is the server's final word (already fired, failed or gone), and the
        // refetch below shows the row's real state; only a failed call may be retried.
        const final =
          err.message === AE_WAKEUP_POSTING_TEXT ||
          (err instanceof ApiError && (err.status === 404 || err.status === 409));
        setError(
          err.message === AE_WAKEUP_POSTING_TEXT
            ? err.message
            : final
              ? `Could not cancel it: ${err.message}`
              : `Could not cancel it: ${err.message}. Try again; until then it will still fire.`,
        );
        void queryClient.invalidateQueries({ queryKey: aeWakeupsKey(sessionId) });
      })
      .finally(() => setBusy(false));
  };
  return (
    <div data-testid="ae-wakeup-row" className="py-1">
      <div className="flex items-start gap-2">
        <AeRailIcon name="clock" className="mt-0.5 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate" title={wake.note}>
            {wake.note}
          </div>
          <div className="truncate text-xs text-muted-foreground">{wakeupWhen(wake.at, now)}</div>
        </div>
        <button
          type="button"
          onClick={cancel}
          disabled={busy || wake.state === "posting"}
          aria-label={`Cancel wake-up: ${wake.note}`}
          className="flex min-h-7 shrink-0 items-center gap-1 self-center rounded-md border border-border bg-muted px-2 text-xs hover:bg-muted/70 disabled:cursor-wait disabled:opacity-60"
        >
          <AeRailIcon name="close" className="size-3.5" />
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 ml-6 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
