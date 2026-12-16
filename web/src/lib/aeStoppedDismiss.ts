// Dismiss on a stopped chat's row (round 4 W5, vote 4A): the server keeps the dismissal for this
// failure, so the row leaves the list, the brief and the alerts in every tab, and a chat that
// stops again shows again.

import type { QueryClient } from "@tanstack/react-query";
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeSeenRunning } from "@/lib/aeWaitingMemo";
import { authenticatedFetch } from "@/lib/identity";

/** The list without *sessionId*'s stopped row, its count less one. */
export function aeWithoutStopped(list: AeWaitingList, sessionId: string): AeWaitingList {
  const gone = list.items.filter((one) => one.kind === "stopped" && one.session_id === sessionId);
  if (gone.length === 0) return list;
  const bySession = { ...list.counts_by_session };
  if (bySession[sessionId]) bySession[sessionId] = Math.max(0, bySession[sessionId] - gone.length);
  const byFamily = { ...list.counts_by_family };
  for (const one of gone) {
    const root = one.family_root ?? sessionId;
    if (byFamily[root]) byFamily[root] = Math.max(0, byFamily[root] - 1);
  }
  const counts: Record<string, number> = { ...list.counts };
  if (counts.stopped) counts.stopped = Math.max(0, counts.stopped - gone.length);
  return {
    ...list,
    items: list.items.filter((one) => !gone.includes(one)),
    counts,
    counts_by_session: bySession,
    counts_by_family: byFamily,
    total: Math.max(0, list.total - gone.length),
  };
}

/** What a live status frame says of a chat, as far as its stopped row goes. */
interface AeStatusFrame {
  id: string;
  status?: string;
  /** False when only its children run: the chat itself may still be stopped. */
  turn_active?: boolean | null;
}

/**
 * A chat that runs again is not stopped: its row leaves the list when the live status says so, not
 * at the next list read, which is seconds behind on a busy box (2026-12-16).
 */
export function aeDropRunning(
  queryClient: QueryClient,
  frames: readonly AeStatusFrame[],
  nowMs = Date.now(),
): void {
  const running: string[] = [];
  for (const { id, status, turn_active } of frames) {
    if (status === "failed") aeSeenRunning.delete(id);
    if (status !== "running" || turn_active === false) continue;
    aeSeenRunning.set(id, nowMs);
    running.push(id);
  }
  const list = queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY);
  if (!list) return;
  const next = running.reduce(aeWithoutStopped, list);
  if (next !== list) queryClient.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, next);
}

/** A list whose read began at *startedMs*, without the stopped rows of chats seen running since. */
export function aeWithoutRunning(list: AeWaitingList, startedMs: number): AeWaitingList {
  let next = list;
  for (const [id, at] of aeSeenRunning) if (at >= startedMs) next = aeWithoutStopped(next, id);
  return next;
}

/** Clear a stopped chat from the list; a refused clear puts it back and throws the reason. */
export async function aeDismissStopped(queryClient: QueryClient, sessionId: string): Promise<void> {
  queryClient.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) =>
    list ? aeWithoutStopped(list, sessionId) : list,
  );
  try {
    const res = await authenticatedFetch("/v1/ae/stopped/dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 409
          ? "that chat is not stopped any more"
          : `the server answered ${res.status}`,
      );
    }
  } finally {
    void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  }
}
