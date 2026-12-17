// The rabbit hole check's card (omnigent-ae, 2026-12-17): a chat past its hours of work, or its
// number of messages, asks once whether it is still one task. The server files it at the end of a
// turn as a `rabbit:` item of the waiting list; nothing is held meanwhile. This file turns the
// item and the chat's progress record into the card's words, and posts the owner's press.

import type { AeProgressAsk, AeProgressView } from "@/lib/aeProgress";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";
import { authenticatedFetch } from "@/lib/identity";

/** Rows the card draws before "+N more". */
export const AE_RABBIT_ROWS = 5;

export type AeRabbitChoice = "keep" | "park" | "handoff";

export interface AeRabbitRow {
  id: string;
  title: string;
  /** "done", "waits for your answer", "one merge left", "3 steps left". */
  state: string;
  /** Done steps of the counted ones, 0 to 100. */
  percent: number;
}

/** A chat's open check in the waiting list. */
export function aeRabbitItem(
  items: readonly AeWaitingItem[] | undefined,
  sessionId: string | null | undefined,
): AeWaitingItem | null {
  if (!sessionId) return null;
  return items?.find((i) => i.kind === "rabbit" && i.session_id === sessionId) ?? null;
}

/** "4 h", or "35 min" under one hour. */
export function aeWorkTime(workS: number): string {
  return workS >= 3600
    ? `${Math.floor(workS / 3600)} h`
    : `${Math.max(1, Math.floor(workS / 60))} min`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The card's heading: the asks on record, or the messages when the chat keeps no record. */
export function aeRabbitTitle(item: AeWaitingItem, asks: number): string {
  const size = asks
    ? plural(asks, "ask", "asks")
    : plural(item.messages ?? 0, "message", "messages");
  return `${aeWorkTime(item.work_s ?? 0)} of work in this chat, ${size}. Still one task?`;
}

function rowOf(ask: AeProgressAsk): AeRabbitRow {
  const steps = ask.checkpoints.filter((s) => s.state !== "dropped" && s.state !== "parked");
  const left = steps.filter((s) => s.state !== "done");
  let state: string;
  if (left.length === 0) state = "done";
  else if (left.some((s) => s.state === "needs_you")) state = "waits for your answer";
  else if (left.every((s) => s.owner.startsWith("pr:")))
    state = left.length === 1 ? "one merge left" : `${left.length} merges left`;
  else state = `${plural(left.length, "step", "steps")} left`;
  const percent = steps.length ? ((steps.length - left.length) / steps.length) * 100 : 100;
  return { id: ask.id, title: ask.title, state, percent };
}

/** The asks of the chat's progress record as rows, at most five, and how many more there are. */
export function aeRabbitRows(view: AeProgressView | null | undefined): {
  rows: AeRabbitRow[];
  more: number;
  total: number;
} {
  const asks = view?.hasRecord ? view.asks : [];
  return {
    rows: asks.slice(0, AE_RABBIT_ROWS).map(rowOf),
    more: Math.max(0, asks.length - AE_RABBIT_ROWS),
    total: asks.length,
  };
}

/** Posts the owner's press; throws the server's own words when it was not taken. */
export async function aePostRabbit(sessionId: string, choice: AeRabbitChoice): Promise<void> {
  const res = await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/rabbit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice }),
  });
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  const message = body?.error?.message;
  throw new Error(
    typeof message === "string" ? message : `The server answered ${res.status}. Try again.`,
  );
}
