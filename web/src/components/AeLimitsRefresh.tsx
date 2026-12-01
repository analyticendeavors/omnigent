// The "Refresh usage" button beside the plan limits' "Updated ..." age (omnigent-ae,
// 2026-12-01). A reading can be a day old, so a click asks the box host to run its limits
// relay now (`POST /v1/ae/limits/refresh`), then reloads the reading. Only an admin gets
// the button: the server sends `can_refresh` with the limits answer to one.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { authenticatedFetch } from "@/lib/identity";
import { cn } from "@/lib/utils";
import { AeRailIcon } from "./aeRail/aeRailUi";

export const AE_LIMITS_REFRESH_PATH = "/v1/ae/limits/refresh";

const FAILED = "Could not refresh. Showing the last reading.";
const UNREACHABLE = "Could not reach the server; try again.";
const SKIPPED_NOTE =
  "A login was read moments ago or is being read now; this updates within a minute.";

/** The server's short reason: `error.message` on a 503, `message` on a run that failed. */
function reasonFrom(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { error, message } = body as { error?: unknown; message?: unknown };
  const nested =
    error && typeof error === "object" ? (error as { message?: unknown }).message : error;
  for (const text of [nested, message]) {
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  return null;
}

/** A browser's own words for a request that never got an answer. */
const NETWORK_FAILURE = /failed to fetch|networkerror|load failed|network request failed/i;

interface RefreshOutcome {
  /** The relay skipped a login read moments ago or being read now. */
  skipped: boolean;
}

async function postRefresh(): Promise<RefreshOutcome> {
  let res: Response;
  try {
    res = await authenticatedFetch(AE_LIMITS_REFRESH_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  } catch (err) {
    const text = err instanceof Error ? err.message : "";
    const unreachable = err instanceof TypeError || NETWORK_FAILURE.test(text);
    throw new Error(unreachable ? UNREACHABLE : FAILED, { cause: err });
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error(reasonFrom(body) ?? FAILED);
  if ((body as { ok?: unknown } | null)?.ok === false) throw new Error(reasonFrom(body) ?? FAILED);
  const counts = (body as { counts?: { skipped?: unknown } | null } | null)?.counts;
  return { skipped: typeof counts?.skipped === "number" && counts.skipped > 0 };
}

export interface AeLimitsRefresh {
  refresh: () => void;
  pending: boolean;
  /** One short line: the last failure, or the note that a login was skipped; else null. */
  error: string | null;
  note: string | null;
}

/**
 * `observedAt` is the reading on screen. A line about an attempt goes away when a newer
 * reading arrives, and a new click clears it at once.
 */
export function useAeLimitsRefresh(observedAt: string | null = null): AeLimitsRefresh {
  const client = useQueryClient();
  const [shown, setShown] = useState<{
    at: string | null;
    error: string | null;
    note: string | null;
  } | null>(null);
  const mutation = useMutation({
    mutationFn: postRefresh,
    onMutate: () => setShown(null),
    onSuccess: (outcome) =>
      setShown({ at: observedAt, error: null, note: outcome.skipped ? SKIPPED_NOTE : null }),
    onError: (err) => setShown({ at: observedAt, error: err.message || FAILED, note: null }),
    onSettled: () =>
      // Even a failed run may have posted some readings, so reload either way.
      Promise.all([
        client.invalidateQueries({ queryKey: ["ae-limits"] }),
        client.invalidateQueries({ queryKey: ["ae-limit-accounts"] }),
      ]),
  });
  const current = shown && shown.at === observedAt ? shown : null;
  return {
    refresh: () => mutation.mutate(),
    pending: mutation.isPending,
    error: current?.error ?? null,
    note: current?.note ?? null,
  };
}

export function AeLimitsRefreshButton({ state }: { state: AeLimitsRefresh }) {
  return (
    <button
      type="button"
      aria-label="Refresh usage"
      title="Get a new reading now"
      data-testid="ae-limits-refresh"
      disabled={state.pending}
      onClick={state.refresh}
      className="-my-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-60 pointer-coarse:size-9"
    >
      <AeRailIcon
        name={state.pending ? "loader" : "refresh"}
        className={cn("size-3.5", state.pending && "animate-spin")}
      />
    </button>
  );
}

export function AeLimitsRefreshError({ state }: { state: AeLimitsRefresh }) {
  const line = state.error ?? state.note;
  if (!line) return null;
  return (
    <p
      className="text-xs text-muted-foreground"
      role="status"
      data-testid="ae-limits-refresh-error"
    >
      {line}
    </p>
  );
}
