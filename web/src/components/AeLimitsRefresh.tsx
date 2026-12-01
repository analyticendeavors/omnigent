// The "Refresh usage" button beside the plan limits' "Updated ..." age (omnigent-ae,
// 2026-12-01). A reading can be a day old, so a click asks the box host to run its limits
// relay now (`POST /v1/ae/limits/refresh`), then reloads the reading. Only an admin gets
// the button: the server sends `can_refresh` with the limits answer to one.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";
import { cn } from "@/lib/utils";
import { AeRailIcon } from "./aeRail/aeRailUi";

export const AE_LIMITS_REFRESH_PATH = "/v1/ae/limits/refresh";

const FAILED = "Could not refresh. Showing the last reading.";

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

async function postRefresh(): Promise<void> {
  const res = await authenticatedFetch(AE_LIMITS_REFRESH_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error(reasonFrom(body) ?? FAILED);
  if ((body as { ok?: unknown } | null)?.ok === false) throw new Error(reasonFrom(body) ?? FAILED);
}

export interface AeLimitsRefresh {
  refresh: () => void;
  pending: boolean;
  /** One short line for the last failed attempt; null when none, or after a good one. */
  error: string | null;
}

export function useAeLimitsRefresh(): AeLimitsRefresh {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: postRefresh,
    onSettled: () =>
      // Even a failed run may have posted some readings, so reload either way.
      Promise.all([
        client.invalidateQueries({ queryKey: ["ae-limits"] }),
        client.invalidateQueries({ queryKey: ["ae-limit-accounts"] }),
      ]),
  });
  return {
    refresh: () => mutation.mutate(),
    pending: mutation.isPending,
    error: mutation.isError ? mutation.error.message || FAILED : null,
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
  if (!state.error) return null;
  return (
    <p
      className="text-xs text-muted-foreground"
      role="status"
      data-testid="ae-limits-refresh-error"
    >
      {state.error}
    </p>
  );
}
