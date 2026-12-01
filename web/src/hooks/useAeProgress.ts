// One chat's progress view. The server owns it; this reads it on a timer and
// again soon after the open chat's status or to-dos change.

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type AeProgressView, parseAeProgress } from "@/lib/aeProgress";
import { authenticatedFetch } from "@/lib/identity";
import { isTempConvId } from "@/lib/tempConversationId";
import { useChatStore } from "@/store/chatStore";

const WORKING_POLL_MS = 10_000;
const IDLE_POLL_MS = 60_000;
const INVALIDATE_THROTTLE_MS = 2_000;

export const aeProgressQueryKey = (sessionId: string | null) => ["ae-progress", sessionId] as const;

/** The answers that mean "no view here": not the owner, or a server without the route. */
const NO_VIEW_STATUSES = [401, 403, 404];

/** Throws on any other failure, so react-query keeps the last good view. */
async function fetchAeProgress(sessionId: string): Promise<AeProgressView | null> {
  const res = await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/progress`);
  if (NO_VIEW_STATUSES.includes(res.status)) return null;
  const view = res.ok ? parseAeProgress(await res.json()) : null;
  if (!view) throw new Error(`Could not read this chat's progress (HTTP ${res.status}).`);
  return view;
}

export function useAeProgress(sessionId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const on = enabled && !!sessionId && !isTempConvId(sessionId);
  // Both are null for any chat but the open one (a folded-open child).
  const status = useChatStore((s) => (s.conversationId === sessionId ? s.sessionStatus : null));
  const todos = useChatStore((s) => (s.conversationId === sessionId ? s.todos : null));
  const query = useQuery({
    queryKey: aeProgressQueryKey(sessionId),
    queryFn: () => fetchAeProgress(sessionId!),
    enabled: on,
    retry: false,
    // react-query holds the timer while the tab is hidden.
    refetchInterval: (q) => {
      // "No view" stops the timer; a change in the open chat still asks again.
      if (q.state.data === null) return false;
      const working =
        status === null
          ? (q.state.data?.counts.running ?? 0) > 0
          : status === "running" || status === "waiting";
      return working ? WORKING_POLL_MS : IDLE_POLL_MS;
    },
  });

  const seen = useRef({ status, todos });
  const invalidatedAt = useRef(0);
  useEffect(() => {
    if (seen.current.status === status && seen.current.todos === todos) return;
    const timer = setTimeout(
      () => {
        seen.current = { status, todos };
        invalidatedAt.current = Date.now();
        if (on) void queryClient.invalidateQueries({ queryKey: aeProgressQueryKey(sessionId) });
      },
      Math.max(0, invalidatedAt.current + INVALIDATE_THROTTLE_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [status, todos, on, sessionId, queryClient]);

  return query;
}
