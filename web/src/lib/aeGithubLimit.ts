// GitHub's hourly limit for the header badge (omnigent-ae, 2026-12-22): `GET
// /v1/ae/github-limit`, which the server answers from memory. The limit is one
// count shared by every chat and the server, and when it is empty merges and
// checks stop until it refills. The server decides `warn`; this file words it.

import { useQuery } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";

export const AE_GITHUB_LIMIT_QUERY_KEY = ["ae", "github-limit"] as const;
const POLL_MS = 60_000;

export interface AeGithubLimit {
  limit: number;
  used: number;
  /** Unix seconds. */
  resetsAt: number;
  /** Unix seconds; `null` when the present pace lasts to the refill. */
  runsOutAt: number | null;
}

/** The answer while the server warns, else `null` (no warning, no count, or not readable). */
export function parseAeGithubLimit(answer: unknown): AeGithubLimit | null {
  const row = (answer ?? {}) as Record<string, unknown>;
  const { limit, used, resets_at: resetsAt, runs_out_at: runsOutAt } = row;
  if (row.warn !== true) return null;
  if (typeof limit !== "number" || typeof used !== "number" || typeof resetsAt !== "number") {
    return null;
  }
  if (!(limit > 0)) return null;
  return { limit, used, resetsAt, runsOutAt: typeof runsOutAt === "number" ? runsOutAt : null };
}

async function fetchAeGithubLimit(): Promise<AeGithubLimit | null> {
  const res = await authenticatedFetch("/v1/ae/github-limit", { method: "GET" });
  if (!res.ok) throw new Error(`GET /v1/ae/github-limit answered ${res.status}`);
  return parseAeGithubLimit(await res.json());
}

/** The limit while there is something to warn about; read once a minute. */
export function useAeGithubLimit(): AeGithubLimit | null {
  const { data, isError } = useQuery({
    queryKey: AE_GITHUB_LIMIT_QUERY_KEY,
    queryFn: fetchAeGithubLimit,
    // At the refill the warning is over: ask then, not up to a minute later.
    refetchInterval: ({ state }) => {
      const left = state.data ? state.data.resetsAt * 1000 - Date.now() : POLL_MS;
      return left > 0 ? Math.min(left + 1000, POLL_MS) : POLL_MS;
    },
    staleTime: POLL_MS / 2,
    retry: false,
  });
  // A server that stopped answering must not leave an old warning on screen.
  if (isError || !data || data.resetsAt * 1000 <= Date.now()) return null;
  return data;
}

/** The share used in whole percent; never "100%" while calls are left. */
export function aeGithubPercent({ limit, used }: AeGithubLimit): number {
  return used >= limit ? 100 : Math.min(Math.floor((used / limit) * 100), 99);
}

function clock(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** What the badge means, in one or two plain sentences. */
export function aeGithubLimitText(state: AeGithubLimit): string {
  const refill = `It refills at ${clock(state.resetsAt)}.`;
  if (state.used >= state.limit) return `Merges and checks wait until the refill. ${refill}`;
  if (state.runsOutAt === null) return refill;
  return `At this pace it runs out about ${clock(state.runsOutAt)}, and merges and checks stop. ${refill}`;
}
