// One-time wake-ups (omnigent-ae), the page's side. The server holds them and posts the note
// into the chat when the time comes (packages/ae_omni_policies/src/ae_omni_policies/wakeups.py).
// This file lists a chat's wake-ups for the rail's Scheduled section and asks the server to
// cancel one. Constants and pure parts live here, not in the component, so a test that mocks
// the component module keeps them.

import { authenticatedFetch } from "@/lib/identity";
import { formatNextRun } from "@/lib/aeRailScheduled";
import { apiErrorFromResponse } from "@/lib/sessionsApi";

export type AeWakeupState = "pending" | "posting" | "fired" | "cancelled" | "failed";

export interface AeWakeup {
  id: string;
  sessionId: string;
  /** When it fires, epoch seconds. */
  at: number;
  note: string;
  state: AeWakeupState;
  /** Why a failed wake-up did not fire. */
  reason: string | null;
}

const STATES: readonly string[] = ["pending", "posting", "fired", "cancelled", "failed"];

export const AE_WAKEUP_CANCELLED_TEXT = "Cancelled. It will not fire.";
export const AE_WAKEUP_POSTING_TEXT = "It is being posted now and cannot be stopped.";
/** How often the rail re-reads the list while a wake-up is still pending. */
export const AE_WAKEUPS_POLL_MS = 60_000;

export function aeWakeupsKey(sessionId: string) {
  return ["ae-rail", "wakeups", sessionId] as const;
}

/** One wire record, or null when it lacks an id, a time or a known state. */
export function aeWakeupOf(raw: unknown): AeWakeup | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  if (typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
  if (typeof r.state !== "string" || !STATES.includes(r.state)) return null;
  return {
    id: r.id,
    sessionId: typeof r.session_id === "string" ? r.session_id : "",
    at: r.at,
    note: typeof r.note === "string" ? r.note : "",
    state: r.state as AeWakeupState,
    reason: typeof r.reason === "string" && r.reason ? r.reason : null,
  };
}

export async function listAeWakeups(sessionId: string): Promise<AeWakeup[]> {
  const res = await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/wakeups`);
  if (!res.ok) throw await apiErrorFromResponse(res);
  const body = (await res.json()) as { wakeups?: unknown };
  if (!Array.isArray(body.wakeups)) return [];
  return body.wakeups.flatMap((raw) => aeWakeupOf(raw) ?? []);
}

/** Cancel one wake-up. A 409 means it is already being posted; that is thrown as plain text. */
export async function cancelAeWakeup(id: string): Promise<void> {
  const res = await authenticatedFetch(`/v1/ae/wakeups/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (res.ok) return;
  if (res.status === 409) {
    // The server answers {"error": {"code", "message", "state"}} (omnigent-ae router _error).
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as { error?: { state?: unknown } };
    if (body.error?.state === "posting") throw new Error(AE_WAKEUP_POSTING_TEXT);
  }
  throw await apiErrorFromResponse(res);
}

/** "Once, today 6:05 PM", "Once, tomorrow 6:05 PM", "Once, Tue 6:05 PM", "Once, Oct 20, 6:05 PM". */
export function wakeupWhen(at: number, now: Date): string {
  const next = new Date(at * 1000);
  const when = formatNextRun(next, now);
  const today = next.toDateString() === now.toDateString();
  return `Once, ${today ? `today ${when}` : when}`;
}
