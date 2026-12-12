// A pop-up or a stuck chat on the waiting list (round 4 W2): the dock answers a pop-up through
// the chat's own resolve route, so a helper's pop-up is answered in the helper, not its lead.

import type { QueryClient } from "@tanstack/react-query";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { approve } from "@/lib/sessionsApi";

/** The list item's fields a pop-up's buttons need. */
export interface AePromptItem {
  id: string;
  kind: string;
  session_id: string | null;
  elicitation_id?: string;
  is_question?: boolean;
}

/** Whether Allow and Deny can answer it here: a tool approval, not a question that needs words. */
export function aeCanAllow(item: AePromptItem): boolean {
  return item.kind === "prompt" && Boolean(item.session_id && item.elicitation_id) && !item.is_question;
}

/** Allow or Deny a pop-up in the chat that owns it, then read the list again. */
export async function aeResolvePrompt(
  queryClient: QueryClient,
  item: AePromptItem,
  allow: boolean,
): Promise<void> {
  if (!aeCanAllow(item)) throw new Error("This pop-up is answered in its chat.");
  await approve(item.session_id!, item.elicitation_id!, { action: allow ? "accept" : "decline" });
  await queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
}
