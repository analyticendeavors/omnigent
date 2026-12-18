// A start card from a chat (omnigent-ae, 2026-12-18, session limit step 7): when a chat starts
// another chat while every slot is taken, nothing starts and the chat keeps working. The server
// files a `start:` item in that chat's waiting list, and the swap card shows above its message
// box. Start it, or Park it then start, starts the new chat once; Not now tells the chat no.

import { aeOrdinal, type AeStartChat, type AeStartFacts } from "@/lib/aeStartCard";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { authenticatedFetch } from "@/lib/identity";

export type AeStartRequestAnswer = "start" | "park" | "not_now";

export const AE_START_REQUEST_QUERY_ROOT = "ae-start-request";

/** The line beside Not now on a start card from a chat. */
export const AE_START_REQUEST_HINT = "Not now tells this chat no";

/** The words above the tiles on a start card from a chat. */
export const AE_START_REQUEST_PARK_LEAD = "Or park one and start it in its place:";

/** This chat's oldest open start card in the waiting list. */
export function aeStartRequestItem(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
): AeWaitingItem | null {
  if (!sessionId || !items) return null;
  let first: AeWaitingItem | null = null;
  for (const item of items) {
    if (item.kind !== "start" || item.session_id !== sessionId || !item.start_id) continue;
    if (first === null || (item.asked_at || 0) < (first.asked_at || 0)) first = item;
  }
  return first;
}

/** "4 chats are at work. Start 'Fabric cost page' as the 5th?" */
export function aeStartRequestQuestion(used: number, title: string): string {
  const at = used === 1 ? "1 chat is at work." : `${used} chats are at work.`;
  return `${at} Start '${title}' as the ${aeOrdinal(used + 1)}?`;
}

/** The card's facts; `null` once it was answered (from any device). Throws when it cannot. */
export async function aeFetchStartRequest(
  requestId: string,
): Promise<(AeStartFacts & { title: string }) | null> {
  const res = await authenticatedFetch(`/v1/ae/start-requests/${encodeURIComponent(requestId)}`, {
    method: "GET",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /v1/ae/start-requests answered ${res.status}`);
  const body = (await res.json()) as Partial<AeStartFacts> & {
    waiting?: unknown;
    title?: unknown;
  };
  if (body.waiting !== true) return null;
  const chats = Array.isArray(body.chats) ? body.chats : [];
  return {
    title: typeof body.title === "string" ? body.title : "",
    limit: Number(body.limit) || 0,
    used: Number(body.used) || 0,
    others: Number(body.others) || 0,
    chats: chats.filter(
      (c): c is AeStartChat =>
        !!c && typeof c.id === "string" && typeof c.title === "string" && typeof c.why === "string",
    ),
  };
}

/**
 * Posts the press. A 409 with `same: true` (answered that way already, here or on another
 * device) counts as done; every other refusal throws the server's words.
 */
export async function aePressStartRequest(
  requestId: string,
  answer: AeStartRequestAnswer,
  parkId?: string,
): Promise<{ parked: string | null }> {
  const res = await authenticatedFetch(
    `/v1/ae/start-requests/${encodeURIComponent(requestId)}/press`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parkId ? { answer, park_id: parkId } : { answer }),
    },
  );
  const body = (await res.json().catch(() => null)) as {
    parked?: unknown;
    error?: { message?: unknown; same?: unknown };
  } | null;
  if (res.ok) return { parked: typeof body?.parked === "string" ? body.parked : null };
  if (res.status === 409 && body?.error?.same === true) return { parked: null };
  const message = body?.error?.message;
  throw new Error(
    typeof message === "string" ? message : `The server answered ${res.status}. Try again.`,
  );
}
