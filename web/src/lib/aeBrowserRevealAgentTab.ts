/**
 * AE: show the agent tab before a screenshot (issue 370, 2026-12-14).
 *
 * The desktop app captures the chat's agent view. When the pane shows another
 * browser tab, that view is hidden and does not paint, so the capture fails with
 * `UnknownVizError`. A screenshot call on the chat that is on screen therefore
 * selects the agent tab first, waits for its bounds (two animation frames, one
 * retry after `AE_REVEAL_RETRY_MS`) and then captures. Other actions and chats
 * that are not on screen never switch tabs.
 */
import { readSessionWorkspaceState } from "@/lib/sessionWorkspaceState";

export const AE_REVEAL_RETRY_MS = 300;

export const AE_OTHER_CHAT_ON_SCREEN_ERROR =
  "Another chat is on screen, so this chat's agent tab cannot be captured. Ask the user to " +
  "switch to this chat, then call browser_screenshot again.";

export const AE_AGENT_TAB_HIDDEN_ERROR =
  "The pane is showing another tab; the agent tab was not visible. Retry, or open the Agent tab.";

const listeners = new Set<(conversationId: string) => void>();

/** `useBrowserTabs` subscribes: select the agent tab of this conversation. */
export function onAgentTabRevealRequest(listener: (conversationId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export interface AeCaptureResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** True when the pane of this chat has another browser tab selected. */
export function aePaneShowsOtherTab(conversationId: string, agentTabId: string): boolean {
  const selected = readSessionWorkspaceState(conversationId).selectedBrowserId;
  return !!selected && selected !== agentTabId;
}

/** Capture the agent view, selecting the agent tab first when the pane shows
 *  another one. `mountedConversationId` is the chat on screen. Never throws. */
export async function aeCaptureAgentTab(
  capture: () => Promise<AeCaptureResult>,
  sourceConversationId: string,
  mountedConversationId: string | null | undefined,
  agentTabId: string,
): Promise<AeCaptureResult> {
  if (mountedConversationId && mountedConversationId !== sourceConversationId) {
    return { ok: false, error: AE_OTHER_CHAT_ON_SCREEN_ERROR };
  }
  const revealed = aePaneShowsOtherTab(sourceConversationId, agentTabId);
  const attempt = async (): Promise<AeCaptureResult> => {
    try {
      const r = await capture();
      if (r?.ok) return r;
      return { ok: false, error: r?.error ?? "No browser open" };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  if (revealed) {
    for (const listener of listeners) listener(sourceConversationId);
    await nextFrame();
    await nextFrame();
  }
  let result = await attempt();
  if (!result.ok && revealed) {
    await sleep(AE_REVEAL_RETRY_MS);
    result = await attempt();
  }
  if (!result.ok && revealed) return { ok: false, error: AE_AGENT_TAB_HIDDEN_ERROR };
  return result;
}
