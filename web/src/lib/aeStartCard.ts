// The swap card (omnigent-ae, 2026-12-18, session limit step 6): when the session limit asks
// about a chat's first message, the question sits above the message box with the chats at work
// and a Park it button on each, in place of the approval card in the chat. The server says what
// to show (`GET /v1/ae/start-card`) and takes the press once (`POST /v1/ae/held/{id}/start`).
// Off on the server (`AE_START_CARD=0`), the approval card shows as before.

import { useSyncExternalStore } from "react";
import { AE_HOLD_CARD_PREFIX } from "@/lib/aeHeldMessages";
import type { AnyBlock } from "@/lib/blocks";
import { authenticatedFetch } from "@/lib/identity";

/** One chat at work, as a tile with Park it. */
export interface AeStartChat {
  id: string;
  title: string;
  /** "answering now", "a job is running", "a helper is at work", "quiet for 48 min". */
  why: string;
}

export interface AeStartFacts {
  limit: number;
  used: number;
  /** Chats of other users at work: counted, never named. */
  others: number;
  chats: AeStartChat[];
}

export type AeStartAnswer = "start" | "park" | "not_now";

export const AE_START_CARD_QUERY_ROOT = "ae-start-card";

/** The message box's placeholder while the card waits: a typed line joins the saved message. */
export const AE_START_PLACEHOLDER = "Add to your message, or start something else";

const SUFFIX: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };

/** 1st, 2nd, 3rd, 4th; 11th to 13th. */
export const aeOrdinal = (n: number): string => {
  const tens = n % 100;
  if (tens >= 10 && tens <= 20) return `${n}th`;
  return `${n}${SUFFIX[n % 10] ?? "th"}`;
};

/** "4 chats are at work. Start this one as the 5th?", from the server's count. */
export function aeStartQuestion(used: number): string {
  const at = used === 1 ? "1 chat is at work." : `${used} chats are at work.`;
  return `${at} Start this one as the ${aeOrdinal(used + 1)}?`;
}

/** The hold id of a limit card, or null for any other card. */
export function aeHoldIdOf(elicitationId: string): string | null {
  return elicitationId.startsWith(AE_HOLD_CARD_PREFIX)
    ? elicitationId.slice(AE_HOLD_CARD_PREFIX.length)
    : null;
}

/** This chat's open limit card, newest last: the one the swap card answers. */
export function aePendingHoldCard(
  blocks: readonly AnyBlock[],
  conversationId: string | null,
): string | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (
      b.type === "elicitation" &&
      b.status === "pending" &&
      (b.targetSessionId == null || b.targetSessionId === conversationId) &&
      aeHoldIdOf(b.elicitationId) !== null
    ) {
      return b.elicitationId;
    }
  }
  return null;
}

// Whether the server shows the swap card: null until it answers. Server-wide, so one value.
let swapOn: boolean | null = null;
const listeners = new Set<() => void>();

export function aeSetStartCardOn(on: boolean | null): void {
  if (swapOn === on) return;
  swapOn = on;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => swapOn;

/** Whether a card is the swap card's to show: a limit card while the server has the card on. */
export function aeSwapOwns(elicitationId: string, on: boolean | null = swapOn): boolean {
  return on === true && aeHoldIdOf(elicitationId) !== null;
}

/** Whether the server shows the swap card: `null` until a chat with a limit card asked. */
export function useAeStartCardOn(): boolean | null {
  return useSyncExternalStore(subscribe, read, read);
}

/** `aeSwapOwns` that re-renders when the server's answer arrives. */
export function useAeSwapOwns(): (elicitationId: string) => boolean {
  const on = useAeStartCardOn();
  return on === true ? ownsWhenOn : ownsNothing;
}

const ownsWhenOn = (elicitationId: string) => aeSwapOwns(elicitationId, true);
const ownsNothing = () => false;

/** The card's facts; `null` when the server has the card off. Throws when it cannot answer. */
export async function aeFetchStartFacts(sessionId: string): Promise<AeStartFacts | null> {
  const res = await authenticatedFetch(
    `/v1/ae/start-card?session_id=${encodeURIComponent(sessionId)}`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`GET /v1/ae/start-card answered ${res.status}`);
  const body = (await res.json()) as Partial<AeStartFacts> & { on?: unknown };
  if (body.on !== true) return null;
  const chats = Array.isArray(body.chats) ? body.chats : [];
  return {
    limit: Number(body.limit) || 0,
    used: Number(body.used) || 0,
    others: Number(body.others) || 0,
    chats: chats.filter(
      (c): c is AeStartChat =>
        !!c && typeof c.id === "string" && typeof c.title === "string" && typeof c.why === "string",
    ),
  };
}

/** What a press did: the chat the server parked for it, if any. */
export interface AePressed {
  parked: string | null;
}

/**
 * Posts the press. Only a 409 with `same: true` (this card was answered that way already, from
 * here or another device) counts as done; every other refusal or failure throws the server's
 * words, so the card can show them and be pressed again.
 */
export async function aePressStart(
  holdId: string,
  answer: AeStartAnswer,
  parkId?: string,
): Promise<AePressed> {
  const res = await authenticatedFetch(`/v1/ae/held/${encodeURIComponent(holdId)}/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parkId ? { answer, park_id: parkId } : { answer }),
  });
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
