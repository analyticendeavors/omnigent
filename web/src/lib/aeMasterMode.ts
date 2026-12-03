// The master chat's mode (omnigent-ae, 2026-12-03): Ask first, Steer or Away with an end
// time. Only the owner's own click sets it (POST /v1/ae/master-chat/mode, a browser-only
// route); the master chat itself has no tool that sets or extends a mode. The slim side panel
// (AeRailMaster) reads and sets it here.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";
import type { AeRailSectionId } from "@/lib/aeSessionRail";

export const AE_MASTER_MODES = ["ask", "steer", "away"] as const;
export type AeMasterMode = (typeof AE_MASTER_MODES)[number];

export const AE_MASTER_MODE_QUERY_KEY = ["ae", "master-chat", "mode"] as const;

/** The server's cap on one Away window, in hours. */
export const AE_AWAY_MAX_HOURS = 24;

export const AE_MASTER_MODE_LABELS: Record<AeMasterMode, string> = {
  ask: "Ask first",
  steer: "Steer",
  away: "Away",
};

/** Helper text for each mode, shown as the button's tooltip and under the switch. */
export const AE_MASTER_MODE_HINTS: Record<AeMasterMode, string> = {
  ask: "Reports only. Every merge, resume and nudge waits for your yes.",
  steer:
    "Resumes stopped work, re-briefs red pull requests and sets merged work to reference, only in sessions it started. Merges and deploys wait for you.",
  away: "Everything in Steer, plus merges of green, reviewed pull requests through the merge gate. Away ends at a time you set, or when you write here.",
};

/** The Away hand-over question's two lines. Deploys gain nothing in Away, so May names none. */
export const AE_AWAY_MAY =
  "May: everything in Steer, plus merge pull requests that are green and reviewed (through the merge gate).";
export const AE_AWAY_NEVER = "Never: force push, delete work, answer a design question for you.";

export interface AeMasterModeState {
  mode: AeMasterMode;
  /** Epoch seconds, only in Away. */
  awayUntil: number | null;
  merges: number;
  mergeCap: number;
  /** False where the browser sign-in check is not installed: the server refuses Away. */
  awayAvailable: boolean;
  wakesToday: number;
}

const count = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;

/** The server's answer, or null when it is not one. */
export function aeMasterModeOf(raw: unknown): AeMasterModeState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const mode = body.mode;
  if (typeof mode !== "string" || !(AE_MASTER_MODES as readonly string[]).includes(mode)) {
    return null;
  }
  const until = body.away_until;
  const awayUntil = typeof until === "number" && Number.isFinite(until) ? until : null;
  if (mode === "away" && awayUntil === null) return null;
  return {
    mode: mode as AeMasterMode,
    awayUntil: mode === "away" ? awayUntil : null,
    merges: count(body.merges),
    mergeCap: count(body.merge_cap),
    awayAvailable: body.away_available === true,
    wakesToday: count(body.wakes_today),
  };
}

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: unknown };
    detail?: unknown;
  } | null;
  const message = body?.error?.message;
  return typeof message === "string" && message ? message : `${fallback} (${res.status}).`;
}

/** `GET /v1/ae/master-chat/mode`. An older server (404) has no modes: null. */
export async function fetchAeMasterMode(): Promise<AeMasterModeState | null> {
  const res = await authenticatedFetch("/v1/ae/master-chat/mode", { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorText(res, "Reading the mode failed"));
  const state = aeMasterModeOf(await res.json());
  if (!state) throw new Error("The server's mode answer was not understood.");
  return state;
}

/** `POST /v1/ae/master-chat/mode`. Throws the server's sentence on a refusal. */
export async function setAeMasterMode(
  mode: AeMasterMode,
  awayUntil: number | null,
): Promise<AeMasterModeState> {
  const res = await authenticatedFetch("/v1/ae/master-chat/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mode === "away" ? { mode, away_until: awayUntil } : { mode }),
  });
  if (!res.ok) throw new Error(await errorText(res, "Changing the mode failed"));
  const state = aeMasterModeOf(await res.json());
  if (!state) throw new Error("The server's mode answer was not understood.");
  return state;
}

/** The mode, read only while `on` (the open chat is the master chat). */
export function useAeMasterMode(on: boolean) {
  return useQuery({
    queryKey: AE_MASTER_MODE_QUERY_KEY,
    queryFn: fetchAeMasterMode,
    enabled: on,
    refetchInterval: on ? 60_000 : false,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
    retry: false,
  });
}

export function useSetAeMasterMode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ mode, awayUntil }: { mode: AeMasterMode; awayUntil: number | null }) =>
      setAeMasterMode(mode, awayUntil),
    onSuccess: (state) => client.setQueryData(AE_MASTER_MODE_QUERY_KEY, state),
  });
}

/**
 * The next time the clock reads `hhmm` (local), as epoch seconds: today when still ahead,
 * else tomorrow. Null for a malformed value.
 */
export function aeAwayEndFrom(hhmm: string, now: Date): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  if (h > 23 || min > 59) return null;
  const end = new Date(now);
  end.setHours(h, min, 0, 0);
  if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
  return Math.floor(end.getTime() / 1000);
}

/** "08:00" for an epoch-seconds end time, in the viewer's own clock. */
export function aeAwayClock(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * The rail sections a chat shows: the master chat shows only its slim panel; every other chat
 * keeps today's sections and never the master panel.
 */
export function aeRailSectionsFor(
  order: readonly AeRailSectionId[],
  isMaster: boolean,
): AeRailSectionId[] {
  return isMaster ? order.filter((id) => id === "master") : order.filter((id) => id !== "master");
}
