// One chat's progress view. The server owns it; this reads it on a timer, when the window
// comes back, and soon after the open chat's status, to-dos or record change.

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type AeProgressView, parseAeProgress } from "@/lib/aeProgress";
import { aeCardSettled, aeFirstToAct, aeHealthyIds } from "@/lib/aeSettledCards";
import { AE_PROGRESS_QUERY_ROOT, AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import type { AnyBlock } from "@/lib/blocks";
import { authenticatedFetch } from "@/lib/identity";
import { isTempConvId } from "@/lib/tempConversationId";
import { useChatStore } from "@/store/chatStore";

const WORKING_POLL_MS = 10_000;
const IDLE_POLL_MS = 60_000;
const INVALIDATE_THROTTLE_MS = 2_000;
const DENIED_POLL_MS = 300_000;

export const aeProgressQueryKey = (sessionId: string | null) =>
  [AE_PROGRESS_QUERY_ROOT, sessionId] as const;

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

// How far back from the newest block a just-landed result is looked for.
const WRITE_TAIL = 200;
const WRITE_TOOL = /(^|__)set_progress$/;

/** The newest `set_progress` call that has its result, "" for none near the end. */
function lastWrite(blocks: readonly AnyBlock[]): string {
  const answered = new Set<string>();
  for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - WRITE_TAIL); i -= 1) {
    const block = blocks[i]!;
    if (block.type === "tool_result") answered.add(block.callId);
    if (block.type !== "tool_group") continue;
    const write = block.executions.find(
      (call) => WRITE_TOOL.test(call.name) && answered.has(call.callId),
    );
    if (write) return write.callId;
  }
  return "";
}

export function useAeProgress(sessionId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const on = enabled && !!sessionId && !isTempConvId(sessionId);
  // Both are null for any chat but the open one (a folded-open child).
  const status = useChatStore((s) => (s.conversationId === sessionId ? s.sessionStatus : null));
  const todos = useChatStore((s) => (s.conversationId === sessionId ? s.todos : null));
  const wrote = useChatStore((s) => (s.conversationId === sessionId ? lastWrite(s.blocks) : ""));
  const query = useQuery({
    queryKey: aeProgressQueryKey(sessionId),
    queryFn: () => fetchAeProgress(sessionId!),
    select: (read) => (read === "denied" ? null : read),
    enabled: on,
    retry: false,
    // The app turns this off; a window left hidden holds a view older than the record.
    refetchOnWindowFocus: "always",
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

  const seen = useRef({ status, todos, wrote });
  const invalidatedAt = useRef(0);
  useEffect(() => {
    const last = seen.current;
    if (last.status === status && last.todos === todos && last.wrote === wrote) return;
    const timer = setTimeout(
      () => {
        seen.current = { status, todos, wrote };
        invalidatedAt.current = Date.now();
        if (on) void queryClient.invalidateQueries({ queryKey: aeProgressQueryKey(sessionId) });
      },
      Math.max(0, invalidatedAt.current + INVALIDATE_THROTTLE_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [status, todos, wrote, on, sessionId, queryClient]);

  // A card leaving the waiting list (its queued answer sent, or it closed) settles its step: read
  // the progress view again now, not at the next timer, so the step is not rebuilt as a task row.
  useEffect(() => {
    if (!on) return;
    // Healthy list to healthy list only: a degraded read neither compares nor moves the baseline.
    let prev = aeHealthyIds(queryClient.getQueryData(AE_WAITING_QUERY_KEY));
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.query.queryKey[1] !== AE_WAITING_QUERY_KEY[1]) return;
      const list = event.query.state.data as Parameters<typeof aeHealthyIds>[0];
      const next = aeHealthyIds(list);
      if (!next) return;
      const settled = prev !== null && aeCardSettled(prev, next);
      prev = next;
      // Every mounted subscriber sees the same departure: only the first acts on a list, so one
      // departure is one request, and that request is fresh (a read already in flight may have
      // started before the server settled the card, so it is cancelled and run again).
      if (settled && list && aeFirstToAct(list, sessionId)) {
        void queryClient.invalidateQueries({ queryKey: aeProgressQueryKey(sessionId) });
      }
    });
  }, [on, sessionId, queryClient]);

  return query;
}
