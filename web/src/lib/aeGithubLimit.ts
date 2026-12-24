// GitHub's hourly limit for the header badge (omnigent-ae, 2026-12-22): `GET
// /v1/ae/github-limit`, which the server answers from memory. The limit is one
// count shared by every chat and the server, and when it is empty merges and
// checks stop until it refills. The server decides `warn`; this file words it.
// GitHub counts pull request questions (GraphQL) apart from the others (REST),
// so the one that runs out first is shown, with its biggest caller (2026-12-23).

import { useQuery } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";

export const AE_GITHUB_LIMIT_QUERY_KEY = ["ae", "github-limit"] as const;
const POLL_MS = 60_000;

export interface AeGithubLimit {
  /** `limit` and `used` are both 0 when GitHub only said that nothing is left. */
  limit: number;
  used: number;
  /** Unix seconds; `null` when GitHub has not said. */
  resetsAt: number | null;
  /** Unix seconds; `null` when the present pace lasts to the refill. */
  runsOutAt: number | null;
  /** Which of GitHub's two counters this is. */
  asks: "pull request questions" | "other questions";
  /** Who used it most in the last hour. */
  biggest: { label: string; calls: number } | null;
}

/** One counter while the server warns about it, else `null`. */
function parseCounter(answer: unknown, asks: AeGithubLimit["asks"]): AeGithubLimit | null {
  const row = (answer ?? {}) as Record<string, unknown>;
  const { limit, used, resets_at: resetsAt, runs_out_at: runsOutAt } = row;
  if (row.warn !== true) return null;
  const known = { asks, biggest: null };
  if (row.remaining === 0 && typeof limit !== "number") {
    return { ...known, limit: 0, used: 0, resetsAt: null, runsOutAt: null };
  }
  if (typeof limit !== "number" || typeof used !== "number" || typeof resetsAt !== "number") {
    return null;
  }
  if (!(limit > 0) || resetsAt * 1000 <= Date.now()) return null;
  return {
    ...known,
    limit,
    used,
    resetsAt,
    runsOutAt: typeof runsOutAt === "number" ? runsOutAt : null,
  };
}

/** Who used this counter most: a caller's `graphql` calls, or the rest of its `calls`. */
function biggestCaller(callers: unknown, asks: AeGithubLimit["asks"]): AeGithubLimit["biggest"] {
  let biggest: AeGithubLimit["biggest"] = null;
  for (const row of Array.isArray(callers) ? callers : []) {
    const { label, calls, graphql } = (row ?? {}) as Record<string, unknown>;
    if (typeof label !== "string" || typeof calls !== "number" || typeof graphql !== "number") {
      continue;
    }
    const used = asks === "pull request questions" ? graphql : calls - graphql;
    if (used > (biggest?.calls ?? 0)) biggest = { label, calls: used };
  }
  return biggest;
}

/** The counter that runs out first while the server warns, else `null` (no warning, no count, or
 * not readable). */
export function parseAeGithubLimit(answer: unknown): AeGithubLimit | null {
  const row = (answer ?? {}) as Record<string, unknown>;
  const ends = (state: AeGithubLimit) =>
    state.used >= state.limit ? 0 : (state.runsOutAt ?? Number.POSITIVE_INFINITY);
  const [first] = [
    parseCounter(row, "other questions"),
    parseCounter(row.graphql, "pull request questions"),
  ]
    .filter((state) => state !== null)
    .sort((a, b) => (ends(a) < ends(b) ? -1 : ends(a) > ends(b) ? 1 : 0));
  return first ? { ...first, biggest: biggestCaller(row.callers, first.asks) } : null;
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
      const refill = state.data?.resetsAt;
      const left = refill ? refill * 1000 - Date.now() : POLL_MS;
      return left > 0 ? Math.min(left + 1000, POLL_MS) : POLL_MS;
    },
    staleTime: POLL_MS / 2,
    retry: false,
  });
  // A server that stopped answering must not leave an old warning on screen.
  if (isError || !data) return null;
  if (data.resetsAt !== null && data.resetsAt * 1000 <= Date.now()) return null;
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
  const refill =
    state.resetsAt === null
      ? "It refills within the hour."
      : `It refills at ${clock(state.resetsAt)}.`;
  if (state.used >= state.limit) return `Merges and checks wait until the refill. ${refill}`;
  if (state.runsOutAt === null) return refill;
  return `At this pace it runs out about ${clock(state.runsOutAt)}, and merges and checks stop. ${refill}`;
}

/** Which counter it is, how much of it is gone, and who used it most. */
export function aeGithubLimitNumbers({ limit, used, asks, biggest }: AeGithubLimit): string {
  const count =
    limit > 0
      ? `${used.toLocaleString()} of ${limit.toLocaleString()} calls for ${asks} used this hour, shared by every chat.`
      : `No calls for ${asks} are left this hour, for any chat.`;
  if (!biggest) return count;
  return `${count} Most in the last hour: ${biggest.label}, ${biggest.calls.toLocaleString()}.`;
}
