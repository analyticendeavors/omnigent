// The master chat's mode (omnigent-ae, 2026-12-03): Off, Ask first, Steer or Away with an end
// time; Away returns to the mode held before it. Only the owner's own click sets it (POST /v1/ae/master-chat/mode, a browser-only
// route); the master chat itself has no tool that sets or extends a mode. The slim side panel
// (AeRailMaster) reads and sets it here.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";
import type { AeRailSectionId } from "@/lib/aeSessionRail";

export const AE_MASTER_MODES = ["off", "ask", "steer", "away"] as const;
export type AeMasterMode = (typeof AE_MASTER_MODES)[number];

// Not under ["ae", "master-chat"]: the rail list subscribes to that prefix for the master chat
// id, and a mode query added under it while the panel renders re-rendered the list mid-render.
export const AE_MASTER_MODE_QUERY_KEY = ["ae", "master-mode"] as const;

/** The server's cap on one Away window, in hours. */
export const AE_AWAY_MAX_HOURS = 24;

export const AE_MASTER_MODE_LABELS: Record<AeMasterMode, string> = {
  off: "Off",
  ask: "Ask first",
  steer: "Steer",
  away: "Away",
};

/** Helper text for each mode, shown as the button's tooltip and under the switch. */
export const AE_MASTER_MODE_HINTS: Record<AeMasterMode, string> = {
  off: "Nothing runs by itself: no check-ins, brief or notes. The cards at the top still update. The chat answers only when you write.",
  ask: "Reports only. Every merge, resume and nudge waits for your yes.",
  steer:
    "Resumes stopped work, re-briefs red pull requests and sets merged work to reference, only in sessions it started. Merges and deploys wait for you.",
  away: "Everything in Steer, plus merges of green, reviewed pull requests through the merge gate. Away ends at a time you set, or when you write here.",
};

/** The Away hand-over question's two lines. Deploys gain nothing in Away, so May names none. */
export const AE_AWAY_MAY =
  "May: everything in Steer, plus merge pull requests that are green and reviewed (through the merge gate).";
export const AE_AWAY_NEVER = "Never: force push, delete work, answer a design question for you.";

/** The hand-over line naming the mode Away returns to when it ends. */
export function aeAwayReturns(mode: AeMasterMode): string {
  return `Afterwards it returns to ${AE_MASTER_MODE_LABELS[mode]}.`;
}

export interface AeMasterModeState {
  mode: AeMasterMode;
  /** Epoch seconds, only in Away. */
  awayUntil: number | null;
  merges: number;
  mergeCap: number;
  /** False where the browser sign-in check is not installed: the server refuses Away. */
  awayAvailable: boolean;
  wakesToday: number;
  /** The mode Away returns to when it ends; only in Away (Ask first when the server names none). */
  previous: Exclude<AeMasterMode, "away"> | null;
}

const count = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;

const returnMode = (v: unknown): Exclude<AeMasterMode, "away"> =>
  v === "off" || v === "steer" ? v : "ask";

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
    previous: mode === "away" ? returnMode(body.previous) : null,
  };
}

/** What to say when a mode request fails: reading the mode, or changing it. */
const FAILED = {
  read: {
    network:
      "Could not reach the server to read the mode. Check the connection; it tries again every minute.",
    server: "The server failed while reading the mode",
    fallback: "Reading the mode failed",
  },
  change: {
    network:
      "Could not reach the server, so the mode did not change. Check the connection and try again.",
    server: "The server failed while changing the mode, so it did not change",
    fallback: "Changing the mode failed",
  },
} as const;
type Failing = keyof typeof FAILED;

export async function errorText(res: Response, what: Failing): Promise<string> {
  if (res.status >= 500) {
    return `${FAILED[what].server} (${res.status}). Try again in a minute; if it keeps failing, check the server log.`;
  }
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: unknown };
    detail?: unknown;
  } | null;
  // A route guard raises HTTPException, whose body is {"detail": "<reason>"}; show it, not the fallback.
  const message = body?.error?.message ?? body?.detail;
  return typeof message === "string" && message
    ? message
    : `${FAILED[what].fallback} (${res.status}). Reload the page and try again.`;
}

/** The request, with a network failure ("Failed to fetch") turned into a sentence. */
async function send(what: Failing, init: RequestInit): Promise<Response> {
  try {
    return await authenticatedFetch("/v1/ae/master-chat/mode", init);
  } catch {
    throw new Error(FAILED[what].network);
  }
}

/** `GET /v1/ae/master-chat/mode`. An older server (404) has no modes: null. */
export async function fetchAeMasterMode(): Promise<AeMasterModeState | null> {
  const res = await send("read", { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorText(res, "read"));
  const state = aeMasterModeOf(await res.json());
  if (!state) throw new Error("The server's mode answer was not understood.");
  return state;
}

/** `POST /v1/ae/master-chat/mode`. Throws the server's sentence on a refusal. */
export async function setAeMasterMode(
  mode: AeMasterMode,
  awayUntil: number | null,
): Promise<AeMasterModeState> {
  const res = await send("change", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mode === "away" ? { mode, away_until: awayUntil } : { mode }),
  });
  if (!res.ok) throw new Error(await errorText(res, "change"));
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
 * The day an end time falls on, from `now`: "" for today, "tomorrow", or the weekday name
 * (an Away window is at most 24 hours, so it never needs a date).
 */
export function aeAwayDay(epochSeconds: number, now: Date): string {
  const end = new Date(epochSeconds * 1000);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(end) - startOf(now)) / 86_400_000);
  if (days === 0) return "";
  if (days === 1) return "tomorrow";
  return end.toLocaleDateString(undefined, { weekday: "long" });
}

/** "08:00", or "08:00 tomorrow" when the end is not today. */
export function aeAwayWhen(epochSeconds: number, now: Date): string {
  const day = aeAwayDay(epochSeconds, now);
  const clock = aeAwayClock(epochSeconds);
  return day ? `${clock} ${day}` : clock;
}

/**
 * Live card sources (fleet-state `sources`, "name: reason") whose failure leaves the deploy line
 * unknown. Without the admin state the server reads neither the hold nor what it keeps waiting.
 */
const HOLD_SOURCES = ["admin state:"];
const MERGED_SOURCES = ["admin state:", "merged pull requests:", "pull requests:"];

/** Which parts of the deploy line a failed read leaves unknown. */
export function aeDeployUnknown(sources: readonly string[]): { hold: boolean; merged: boolean } {
  const failed = (prefixes: string[]) =>
    sources.some((s) => prefixes.some((p) => s.toLowerCase().startsWith(p)));
  return { hold: failed(HOLD_SOURCES), merged: failed(MERGED_SOURCES) };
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
