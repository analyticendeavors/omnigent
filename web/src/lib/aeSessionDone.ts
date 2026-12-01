// "Mark session done" after a merge: one call to omnigent-ae's
// `POST /v1/ae/sessions/{id}/done`. The server sets `ae.status` to review and
// posts one fixed turn asking the session to ask the owner before it cleans
// anything up; this page sends no words. omnigent-ae, 2026-11-30.

import { authenticatedFetch } from "@/lib/identity";

export interface AeSessionDone {
  status: "review" | "reference";
  /** Whether the cleanup question reached the session. */
  asked: boolean;
  /** Why it was not asked: `already-done`, or what failed. */
  reason?: string;
}

/** The status line, plus the reason from this route's `{error: {code, message}}` body. */
async function failureText(res: Response): Promise<string> {
  const status = `${res.status} ${res.statusText}`.trim();
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  const message = body?.error?.message;
  return typeof message === "string" && message ? `${status}: ${message}` : status;
}

/** Mark the session done; throws with the server's answer. */
export async function markAeSessionDone(sessionId: string): Promise<AeSessionDone> {
  const res = await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/done`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(await failureText(res));
  return (await res.json()) as AeSessionDone;
}

/** What the card says once the click went through. */
export function aeSessionDoneText({ asked, reason }: AeSessionDone): string {
  const done = "Session marked done. Its slot is free.";
  if (asked) return `${done} It will ask before cleaning up.`;
  return reason === "already-done" ? done : `${done} The cleanup question did not send.`;
}
