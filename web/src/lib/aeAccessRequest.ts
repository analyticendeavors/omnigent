// Access requests (omnigent-ae, 2026-12-24), the page's side. An agent asks for one listed job
// outside the box: store a key, change a limit, or restart an app for a while. The chat's owner
// says yes or no on the card, and the server does the job. No secret value ever reaches the page.

import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { aeJumpToCard } from "@/lib/aeJumpToCard";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import { type AeWaitingItem, useAeWaitingShown } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { authenticatedFetch } from "@/lib/identity";
import { apiErrorFromResponse } from "@/lib/sessionsApi";

const JOBS = ["store_key", "set_limit", "restart"] as const;
const OPEN_STATES = ["open", "running", "active"] as const;
const ENDED_STATES = [
  "done",
  "partial",
  "failed",
  "unknown",
  "declined",
  "expired",
  "ended",
] as const;

export type AeAccessJob = (typeof JOBS)[number];
export type AeAccessState = (typeof OPEN_STATES)[number] | (typeof ENDED_STATES)[number];

/** All times are epoch seconds. */
export interface AeAccessWindow {
  openedAt: number;
  expiresAt: number;
  endedAt: number | null;
  restarts: number;
}

export interface AeAccessRequest {
  id: string;
  job: AeAccessJob;
  state: AeAccessState;
  /** The agent's own words, drawn as text only; may be empty. */
  reason: string;
  closesAt: number | null;
  askedAt: number;
  endedAt: number | null;
  /** The server's sentence about what went wrong. */
  error: string | null;
  app: string;
  appLabel: string;
  secret: string | null;
  sourceLabel: string;
  targetLabel: string;
  sourceUpdatedAt: number | null;
  setting: string | null;
  settingLabel: string | null;
  oldValue: string | null;
  defaultValue: number | null;
  newValue: number | null;
  maxMinutes: number;
  maxRestarts: number;
  window: AeAccessWindow | null;
  steps: string[];
}

/** How often a chat with an open request is read again. */
export const AE_ACCESS_POLL_MS = 5_000;
/** How long an ended request's row stays at the end of the chat. */
const TELL_MS = 10 * 60_000;
/** The waiting list's kind, and its item id's prefix. */
const WAITING_PREFIX = "access:";

export const AE_ICON_SHIELD_LOCK: AeTablerIconNode = [
  ["path", { d: "M12 3l7 3v5c0 5 -3 8 -7 10c-4 -2 -7 -5 -7 -10v-5z" }],
  ["path", { d: "M10.4 10.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0" }],
  ["path", { d: "M12 12v3" }],
];
export const AE_ICON_CLOCK: AeTablerIconNode = [
  ["path", { d: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" }],
  ["path", { d: "M12 7v5l3 2" }],
];
export const AE_ICON_BOX: AeTablerIconNode = [
  ["path", { d: "M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2" }],
  ["path", { d: "M4 10h16" }],
];
export const AE_ICON_SLIDERS: AeTablerIconNode = [
  ["path", { d: "M4 8h9" }],
  ["path", { d: "M17 8h3" }],
  ["path", { d: "M4 16h3" }],
  ["path", { d: "M11 16h9" }],
  ["path", { d: "M13 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" }],
  ["path", { d: "M7 16a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" }],
];

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const words = (v: unknown): string | null => (typeof v === "string" && v.trim()) || null;

function windowOf(raw: unknown): AeAccessWindow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const w = raw as Record<string, unknown>;
  const openedAt = num(w.opened_at);
  const expiresAt = num(w.expires_at);
  if (openedAt === null || expiresAt === null) return null;
  return { openedAt, expiresAt, endedAt: num(w.ended_at), restarts: num(w.restarts) ?? 0 };
}

/**
 * One wire record, or null when it is malformed. The card asks for a yes, so a row that cannot
 * say what the yes is for (no secret, no setting, no new value) is malformed too.
 */
export function aeAccessRequestOf(raw: unknown): AeAccessRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = words(r.id);
  const app = words(r.app);
  const job = JOBS.find((j) => j === r.job);
  const state = [...OPEN_STATES, ...ENDED_STATES].find((s) => s === r.state);
  const askedAt = num(r.asked_at);
  if (!id || !app || !job || !state || askedAt === null) return null;
  const secret = words(r.secret);
  const setting = words(r.setting);
  const newValue = num(r.new_value);
  const window = windowOf(r.window);
  if (job === "store_key" && !secret) return null;
  if (job === "set_limit" && (!setting || newValue === null)) return null;
  if (state === "active" && (job !== "restart" || !window)) return null;
  return {
    id,
    job,
    state,
    reason: words(r.reason)?.trim() ?? "",
    closesAt: num(r.closes_at),
    askedAt,
    endedAt: num(r.ended_at),
    error: words(r.error),
    app,
    appLabel: words(r.app_label) ?? app,
    secret,
    sourceLabel: words(r.source_label) ?? "the source vault",
    targetLabel: words(r.target_label) ?? "the app's vault",
    sourceUpdatedAt: num(r.source_updated_at),
    setting,
    settingLabel: words(r.setting_label),
    oldValue: words(r.old_value),
    defaultValue: num(r.default_value),
    newValue,
    maxMinutes: num(r.max_minutes) ?? 60,
    maxRestarts: num(r.max_restarts) ?? 5,
    window,
    steps: Array.isArray(r.steps) ? r.steps.filter((s) => typeof s === "string") : [],
  };
}

export const aeAccessOpen = (request: Pick<AeAccessRequest, "state">): boolean =>
  OPEN_STATES.some((s) => s === request.state);

/** Ended a moment ago: its row still stands at the end of the chat. */
export const aeAccessJustEnded = (request: AeAccessRequest): boolean =>
  !aeAccessOpen(request) && Date.now() - (request.endedAt ?? 0) * 1000 < TELL_MS;

// ── reading ────────────────────────────────────────────────────────────

export const aeAccessRequestsKey = (sessionId: string) =>
  ["ae", "access-requests", sessionId] as const;

/** A chat's requests, newest first; none when the feature is off or the server is older. */
export async function fetchAeAccessRequests(sessionId: string): Promise<AeAccessRequest[]> {
  const res = await authenticatedFetch(
    `/v1/ae/sessions/${encodeURIComponent(sessionId)}/access-requests`,
  );
  if (res.status === 404) return [];
  if (!res.ok) throw await apiErrorFromResponse(res);
  const body = (await res.json()) as { on?: unknown; requests?: unknown } | null;
  if (body?.on !== true || !Array.isArray(body.requests)) return [];
  return body.requests.flatMap((raw) => aeAccessRequestOf(raw) ?? []);
}

const NONE: readonly AeAccessRequest[] = [];

/**
 * A chat's requests: read on open, again when the waiting list's requests for this chat change,
 * and on a timer only while one is open, running or active.
 */
export function useAeAccessRequests(sessionId: string): readonly AeAccessRequest[] {
  const queryClient = useQueryClient();
  const listed = (useAeWaitingShown() ?? [])
    .filter((item) => item.kind === "access" && item.session_id === sessionId)
    .map((item) => item.id)
    .join(",");
  const { data } = useQuery({
    queryKey: aeAccessRequestsKey(sessionId),
    queryFn: () => fetchAeAccessRequests(sessionId),
    staleTime: AE_ACCESS_POLL_MS,
    retry: false,
    refetchInterval: (query) =>
      listed || query.state.data?.some(aeAccessOpen) ? AE_ACCESS_POLL_MS : false,
  });
  const seen = useRef(listed);
  useEffect(() => {
    if (seen.current === listed) return;
    seen.current = listed;
    void queryClient.invalidateQueries({ queryKey: aeAccessRequestsKey(sessionId) });
  }, [sessionId, listed, queryClient]);
  return data ?? NONE;
}

/**
 * Read a chat's requests now; null when the read failed. `answered`, the row a press answered
 * with, is shown at once and stays when the read fails.
 */
export async function reloadAeAccessRequests(
  queryClient: QueryClient,
  sessionId: string,
  answered: AeAccessRequest | null = null,
): Promise<AeAccessRequest[] | null> {
  void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  const queryKey = aeAccessRequestsKey(sessionId);
  // A read that left before the press would bring the old state back. Cancelling one also puts
  // back what it started from, so the answered row goes in after.
  await queryClient.cancelQueries({ queryKey });
  if (answered) {
    queryClient.setQueryData<AeAccessRequest[]>(queryKey, (list) =>
      list?.map((row) => (row.id === answered.id ? answered : row)),
    );
  }
  try {
    return await queryClient.fetchQuery({
      queryKey,
      queryFn: () => fetchAeAccessRequests(sessionId),
      staleTime: 0,
      retry: false,
    });
  } catch {
    return null;
  }
}

// ── answering ──────────────────────────────────────────────────────────

export type AeAccessPress = "approve" | "decline" | "end";

/**
 * Send one press. Answers the request's new row, or null when a good answer holds no valid row
 * of this request. Throws an ApiError, or a TypeError when no answer came.
 */
export async function pressAeAccess(
  id: string,
  press: AeAccessPress,
): Promise<AeAccessRequest | null> {
  const res = await authenticatedFetch(
    `/v1/ae/access-requests/${encodeURIComponent(id)}/${press}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  if (!res.ok) throw await apiErrorFromResponse(res);
  const row = aeAccessRequestOf(await res.json().catch(() => null));
  return row?.id === id ? row : null;
}

// ── the way to the card ────────────────────────────────────────────────

/** A request whose chat is being opened from a list; its card takes the jump when it mounts. */
let wanted: string | null = null;

const findCard = (id: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-ae-access]")].find(
    (el) => el.dataset.aeAccess === id,
  );

function jump(id: string): void {
  aeJumpToCard(() => findCard(id));
  findCard(id)?.focus({ preventScroll: true });
}

/** Bring a waiting item's card into view, now or as soon as its chat has drawn it. */
export function aeOpenAccessCard(item: Pick<AeWaitingItem, "id">): void {
  const id = item.id.slice(WAITING_PREFIX.length);
  if (findCard(id)) jump(id);
  else wanted = id;
}

/** Called by a card as it mounts. */
export function aeAccessCardMounted(id: string): void {
  if (wanted !== id) return;
  wanted = null;
  jump(id);
}
