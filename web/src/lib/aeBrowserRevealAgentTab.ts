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
import { AE_BLANK_CAPTURE_ERROR, aeIsBlankCapture } from "@/lib/aeBrowserTypedAction";
import { readSessionWorkspaceState } from "@/lib/sessionWorkspaceState";

export const AE_REVEAL_RETRY_MS = 300;

export const AE_AGENT_TAB_HIDDEN_HINT =
  "The pane is showing another tab; the agent tab was not visible. Retry, or open the Agent tab.";

/** Longest wait for one animation frame; frames do not fire in a minimised window. */
export const AE_FRAME_WAIT_MS = 100;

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

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
const nextFrame = () =>
  Promise.race([
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    }),
    sleep(AE_FRAME_WAIT_MS),
  ]);

/** True when the pane of this chat has another browser tab selected. */
export function aePaneShowsOtherTab(conversationId: string, agentTabId: string): boolean {
  const selected = readSessionWorkspaceState(conversationId).selectedBrowserId;
  return !!selected && selected !== agentTabId;
}

export interface AeCaptureView {
  /** The chat on screen now, read fresh each time (null or undefined: unknown). */
  mounted: () => string | null | undefined;
  /** False once the relay has unmounted. */
  alive: () => boolean;
}

const usable = (r: AeCaptureResult | undefined): boolean =>
  !!r?.ok && !!r.dataUrl && !aeIsBlankCapture(r.dataUrl);

/** Capture the agent view. When the chat is on screen and its pane shows another
 *  tab, select the agent tab first, wait for it to paint, capture, and retry once
 *  (re-selecting the tab if the user picked another). A chat that is not on screen
 *  is captured directly, as before. Never throws. */
export async function aeCaptureAgentTab(
  capture: () => Promise<AeCaptureResult>,
  sourceConversationId: string,
  view: AeCaptureView,
  agentTabId: string,
): Promise<AeCaptureResult> {
  const stopped: AeCaptureResult = { ok: false, error: "browser relay context changed" };
  const viewed = () => {
    const mounted = view.mounted();
    return mounted == null || mounted === sourceConversationId;
  };
  const reveal = async (): Promise<boolean> => {
    if (!viewed() || !aePaneShowsOtherTab(sourceConversationId, agentTabId)) return false;
    for (const listener of listeners) listener(sourceConversationId);
    await nextFrame();
    await nextFrame();
    return true;
  };
  const attempt = async (): Promise<AeCaptureResult> => {
    try {
      const r = await capture();
      return r ?? { ok: false, error: "No browser open" };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  const revealed = await reveal();
  if (!view.alive()) return stopped;
  let result = await attempt();
  if (usable(result) || !revealed) return result;
  await sleep(AE_REVEAL_RETRY_MS);
  if (!view.alive()) return stopped;
  await reveal();
  if (!view.alive()) return stopped;
  result = await attempt();
  if (usable(result)) return result;
  const why = result.ok ? AE_BLANK_CAPTURE_ERROR : (result.error ?? "No browser open");
  return { ok: false, error: `Screenshot failed: ${why} ${AE_AGENT_TAB_HIDDEN_HINT}` };
}
