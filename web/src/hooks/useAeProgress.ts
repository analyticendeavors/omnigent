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
const DENIED_POLL_MS = 300_000;

export const aeProgressQueryKey = (sessionId: string | null) => ["ae-progress", sessionId] as const;

/**
 * One read. "denied" (401, 403) and null (404: a server without the route) both
 * show no view, but a refusal can pass, so only it is asked again on a timer.
 * Throws on any other failure, so react-query keeps the last good view.
 */
async function fetchAeProgress(sessionId: string): Promise<AeProgressView | "denied" | null> {
  const res = await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/progress`);
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) return "denied";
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
    select: (read) => (read === "denied" ? null : read),
    enabled: on,
    retry: false,
    // react-query holds the timer while the tab is hidden.
    refetchInterval: (q) => {
      const read = q.state.data;
      // A 404 stops the timer; a change in the open chat still asks again.
      if (read === null) return false;
      if (read === "denied") return DENIED_POLL_MS;
      const working =
        status === null
          ? (read?.counts.running ?? 0) > 0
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
