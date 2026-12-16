// A question card the agent closes (`close_card`) leaves the waiting list when the tool's result
// lands in the open chat (omnigent-ae, 2026-12-16). The list's own read is seconds behind on a busy
// box, and until it came the closed card stayed answerable and a press on it was refused.

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { aeDropSettled } from "@/lib/aeServerQueue";
import { type AeWaitingList, useAeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import type { AnyBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";

// How far back from the newest block a just-landed result is looked for.
const CLOSE_TAIL = 200;
const CLOSE_TOOL = /(^|__)close_card$/;
// The result is JSON, or JSON inside a JSON string.
const CLOSED = /"closed\\*"\s*:\s*true/;

/** The ids of the cards `close_card` closed near the end of the chat, joined with spaces. */
export function aeClosedCardIds(blocks: readonly AnyBlock[]): string {
  const from = Math.max(0, blocks.length - CLOSE_TAIL);
  // The calls first: this runs on every store update, and most chats have none, so no other
  // tool's output is ever searched.
  const asked = new Map<string, string>();
  for (let i = from; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (block.type !== "tool_group") continue;
    for (const call of block.executions) {
      const id = call.arguments?.card_id;
      if (CLOSE_TOOL.test(call.name) && typeof id === "string") asked.set(call.callId, id);
    }
  }
  if (asked.size === 0) return "";
  const ids: string[] = [];
  for (let i = from; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    const id = block.type === "tool_result" ? asked.get(block.callId) : undefined;
    // A refused close answers an error, so only a result that says closed counts.
    if (id && block.type === "tool_result" && CLOSED.test(block.output)) ids.push(id);
  }
  return ids.join(" ");
}

/**
 * Drops the open chat's just-closed cards from the list, then reads the list again. A card whose
 * answer still waits to send leaves too, as the server lists it; that answer goes out all the same.
 */
export function useAeClosedCards(sessionId: string | null): void {
  const queryClient = useQueryClient();
  const closed = useChatStore((s) =>
    s.conversationId === sessionId ? aeClosedCardIds(s.blocks) : "",
  );
  // A first read already on its way can land after the close and still hold the card.
  const loaded = useAeWaitingList().data !== undefined;
  useEffect(() => {
    if (!closed || !loaded) return;
    const list = queryClient.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY);
    if (!list) return;
    const next = closed.split(" ").reduce((held, id) => aeDropSettled(held, id), list);
    if (next === list) return;
    queryClient.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, next);
    void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  }, [closed, loaded, queryClient]);
}
