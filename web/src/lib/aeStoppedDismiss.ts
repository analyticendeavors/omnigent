// Dismiss on a stopped chat's row (round 4 W5, vote 4A): the server keeps the dismissal for this
// failure, so the row leaves the list, the brief and the alerts in every tab, and a chat that
// stops again shows again.

import type { QueryClient } from "@tanstack/react-query";
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { authenticatedFetch } from "@/lib/identity";

/** The list without *sessionId*'s stopped row, its count less one. */
export function aeWithoutStopped(list: AeWaitingList, sessionId: string): AeWaitingList {
  const gone = list.items.filter((one) => one.kind === "stopped" && one.session_id === sessionId);
  if (gone.length === 0) return list;
  const bySession = { ...list.counts_by_session };
  if (bySession[sessionId]) bySession[sessionId] = Math.max(0, bySession[sessionId] - gone.length);
  const counts: Record<string, number> = { ...list.counts };
  if (counts.stopped) counts.stopped = Math.max(0, counts.stopped - gone.length);
  return {
    ...list,
    items: list.items.filter((one) => !gone.includes(one)),
    counts,
    counts_by_session: bySession,
    total: Math.max(0, list.total - gone.length),
  };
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
        res.status === 409 ? "that chat is not stopped any more" : `the server answered ${res.status}`,
      );
    }
  } finally {
    void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  }
}
