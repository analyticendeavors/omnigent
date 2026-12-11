// What a queued line does on the server once it is sent (omnigent-ae, 2026-12-10). An answer,
// a clear or an Explain more is queued as the chat's line with the action beside it; the action
// is posted only when the queue actually sends the line. A line the user deletes, edits or that
// fails to send never posts, so the item stays open on the server and the row stays answerable.
// This file imports no card or store module: the chat store calls it from its send paths.

import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { aeAnswerNotSent, aeAnswerSendingAgain } from "@/lib/aeAnsweredHere";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { authenticatedFetch } from "@/lib/identity";

export type AeDismissReason = "already_done" | "not_needed" | "wrong_ask";

/** The server write a queued line carries; it survives a reload with the line. */
export interface AeQueuedAction {
  kind: "answer" | "dismiss" | "explain" | "step-dismiss";
  itemId: string;
  sessionId: string;
  stepId?: string;
  stepName?: string;
  reason?: AeDismissReason;
  answer?: string;
  /** An answer too long for the answer route: the line carries it and nothing is posted. */
  lineOnly?: boolean;
}

const KINDS = new Set(["answer", "dismiss", "explain", "step-dismiss"]);
const REASONS = new Set(["already_done", "not_needed", "wrong_ask"]);

/** A stored action read back, or undefined when it is not one. */
export function aeReadQueuedAction(raw: unknown): AeQueuedAction | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !KINDS.has(r.kind)) return undefined;
  if (typeof r.itemId !== "string" || typeof r.sessionId !== "string") return undefined;
  const action: AeQueuedAction = {
    kind: r.kind as AeQueuedAction["kind"],
    itemId: r.itemId,
    sessionId: r.sessionId,
  };
  if (typeof r.stepId === "string") action.stepId = r.stepId;
  if (typeof r.stepName === "string") action.stepName = r.stepName;
  if (typeof r.reason === "string" && REASONS.has(r.reason)) {
    action.reason = r.reason as AeDismissReason;
  }
  if (typeof r.answer === "string") action.answer = r.answer;
  if (r.lineOnly === true && action.kind === "answer") action.lineOnly = true;
  if ((action.kind === "dismiss" || action.kind === "step-dismiss") && !action.reason)
    return undefined;
  if (action.kind === "step-dismiss" && !action.stepId) return undefined;
  if (action.kind === "answer" && !action.answer && !action.lineOnly) return undefined;
  return action;
}

function routeOf(action: AeQueuedAction): { path: string; body: unknown } {
  const card = (verb: string) => `/v1/ae/cards/${encodeURIComponent(action.itemId)}/${verb}`;
  switch (action.kind) {
    case "answer":
      return { path: card("answer"), body: { answer: action.answer, deliver: "client" } };
    case "explain":
      return { path: card("explain"), body: {} };
    case "dismiss":
      return { path: card("dismiss"), body: { reason: action.reason } };
    case "step-dismiss":
      return {
        path: "/v1/ae/steps/dismiss",
        body: { session_id: action.sessionId, step_id: action.stepId, reason: action.reason },
      };
  }
}

// ── actions taken from the queue but not yet settled in the list, by item id ──

/** How long a send may hold its item before the hold lapses (a send that never reports). */
const SENDING_MAX_MS = 120_000;

interface Held {
  action: AeQueuedAction;
  /** One per send, so an earlier send's lapse timer never ends a later retry's hold. */
  token: number;
}
const inFlight = new Map<string, Held>();
let nextToken = 0;
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

/** The action of a line the queue took for sending, until the list has been read again. */
export function aeActionInFlight(itemId: string): AeQueuedAction | null {
  return inFlight.get(itemId)?.action ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders when an action starts or ends posting. */
export function useAeActionsInFlight(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** Test seam. */
export function aeResetActionsInFlight(): void {
  inFlight.clear();
  changed();
}

/** The queue took the line carrying *action* to send it: its row stays answered meanwhile. */
export function aeActionSending(action: AeQueuedAction): void {
  if (action.kind === "answer") aeAnswerSendingAgain(action.itemId);
  const token = ++nextToken;
  inFlight.set(action.itemId, { action, token });
  changed();
  setTimeout(() => {
    if (inFlight.get(action.itemId)?.token !== token) return;
    inFlight.delete(action.itemId);
    changed();
  }, SENDING_MAX_MS);
}

/** The send failed or was refused: the row is answerable again (the line may wait to retry). */
export function aeActionNotSent(action: AeQueuedAction): void {
  if (action.kind === "answer") aeAnswerNotSent(action.itemId);
  if (inFlight.get(action.itemId)?.action !== action) return;
  inFlight.delete(action.itemId);
  changed();
}

async function post(action: AeQueuedAction): Promise<Response> {
  const { path, body } = routeOf(action);
  return authenticatedFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * The queue sent a line that carries *action*: record it on the server. The answer route's
 * line is ignored (the chat already has it). A refusal (409 settled, 404 gone) is fine; a
 * network failure retries once, then is left: the chat has the line, and the server's
 * `answered_pending` keeps the row ticked.
 */
export async function aeQueuedSent(
  action: AeQueuedAction,
  queryClient: QueryClient | null,
): Promise<void> {
  if (action.lineOnly) {
    if (inFlight.get(action.itemId)?.action === action) {
      inFlight.delete(action.itemId);
      changed();
    }
    await queryClient?.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
    return;
  }
  inFlight.set(action.itemId, { action, token: ++nextToken });
  changed();
  try {
    const attempt = async () => {
      const res = await post(action);
      if (!res.ok) {
        console.debug("[ae-queued-action] server refused", action.kind, action.itemId, res.status);
      }
    };
    try {
      await attempt();
    } catch {
      // One retry for a network failure; after that the server's answered_pending takes over.
      await attempt().catch((error: unknown) =>
        console.debug("[ae-queued-action] could not post", action.kind, action.itemId, error),
      );
    }
    await queryClient?.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  } finally {
    if (inFlight.get(action.itemId)?.action === action) inFlight.delete(action.itemId);
    changed();
  }
}
