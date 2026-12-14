/**
 * AE: show the agent tab before a screenshot (issue 370, 2026-12-14).
 *
 * The desktop app captures the chat's agent view. When the pane shows another
 * browser tab, that view is hidden and does not paint, so the capture fails with
 * `UnknownVizError`. A screenshot call on the chat that is on screen therefore
 * selects the agent tab first, waits for its bounds (two animation frames, one
 * retry after `AE_REVEAL_RETRY_MS`) and then captures. Other actions and chats
 * that are not on screen never switch tabs.
 *
 * AE (issue 905, 2026-12-14): the desktop shell can also return an empty image for
 * a view that is on screen. A blank capture is retried (3 attempts over about 1 s)
 * on both paths. When every attempt is blank, the error ends in a one-line
 * diagnostic of what this window saw (no ids, urls or titles), and a chat that is
 * on screen with its view attached gets one detach and re-attach and a last capture.
 */
import { AE_BLANK_CAPTURE_ERROR, aeIsBlankCapture } from "@/lib/aeBrowserTypedAction";
import { readSessionWorkspaceState } from "@/lib/sessionWorkspaceState";

export const AE_REVEAL_RETRY_MS = 300;

/** Overall budget for one screenshot call, well under the server's 30 s action timeout. */
export const AE_CAPTURE_BUDGET_MS = 20_000;

export interface AeCaptureOpts {
  deadlineAt?: number;
}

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

const isBlankOk = (r: AeCaptureResult): boolean =>
  r.ok && !!r.dataUrl && aeIsBlankCapture(r.dataUrl);

/** Gaps before attempt 2 and attempt 3 of a blank capture (about 1 s in all). */
export const AE_BLANK_RETRY_GAPS_MS = [300, 700] as const;

/** Desktop bridge methods the diagnostic uses; every one may be missing. */
export interface AeDiagBridge {
  browserHasView?: (conversationId: string) => Promise<{ exists: boolean; url?: string }>;
  browserSetActive?: (conversationId: string | null) => Promise<unknown>;
  onBrowserHostActiveChanged?: (
    callback: (payload: { conversationId: string | null }) => void,
  ) => () => void;
}

let lastHostActive: { id: string | null; at: number } | undefined;
let hostActiveSubscribed = false;

/** Record which chat's view the shell last attached (subscribes once, never throws). */
export function aeTrackBrowserHostActive(bridge: AeDiagBridge | null | undefined): void {
  if (hostActiveSubscribed || typeof bridge?.onBrowserHostActiveChanged !== "function") return;
  try {
    bridge.onBrowserHostActiveChanged((p) => {
      lastHostActive = { id: p?.conversationId ?? null, at: Date.now() };
    });
    hostActiveSubscribed = true;
  } catch {
    /* an older shell: the diagnostic reports attached=n/a */
  }
}

/** Test helper: forget the tracked attach state. */
export function aeResetBrowserHostActive(): void {
  lastHostActive = undefined;
  hostActiveSubscribed = false;
}

const yn = (v: boolean | undefined): string => (v === undefined ? "n/a" : v ? "yes" : "no");

/** Capture the agent view. When the chat is on screen and its pane shows another
 *  tab, select the agent tab first, wait for it to paint, capture, and retry once
 *  (re-selecting the tab if the user picked another). A blank capture is retried up
 *  to 3 attempts in all. A chat that is not on screen is captured directly, as
 *  before. Never throws. */
export async function aeCaptureAgentTab(
  capture: (opts?: AeCaptureOpts) => Promise<AeCaptureResult>,
  sourceConversationId: string,
  view: AeCaptureView,
  agentTabId: string,
  bridge?: AeDiagBridge,
): Promise<AeCaptureResult> {
  const deadlineAt = Date.now() + AE_CAPTURE_BUDGET_MS;
  const spent = () => Date.now() >= deadlineAt;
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
  let attempts = 0;
  const attempt = async (): Promise<AeCaptureResult> => {
    attempts += 1;
    try {
      const r = await capture({ deadlineAt });
      return r ?? { ok: false, error: "No browser open" };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  const revealed = await reveal();
  if (!view.alive()) return stopped;
  let result = await attempt();
  if (usable(result)) return result;
  if (revealed && !spent()) {
    await sleep(AE_REVEAL_RETRY_MS);
    if (!view.alive()) return stopped;
    await reveal();
    if (!view.alive()) return stopped;
    result = await attempt();
    if (usable(result)) return result;
  }
  // Attempts so far (1 or 2) decide which gaps remain.
  for (const gap of AE_BLANK_RETRY_GAPS_MS.slice(attempts - 1)) {
    if (!isBlankOk(result) || spent()) break;
    // oxlint-disable-next-line no-await-in-loop -- retries are sequential by design
    await sleep(gap);
    if (!view.alive()) return stopped;
    // oxlint-disable-next-line no-await-in-loop -- retries are sequential by design
    result = await attempt();
    if (usable(result)) return result;
  }
  if (!revealed && !isBlankOk(result)) return result;
  let diag = "";
  if (isBlankOk(result)) {
    const outcome = await aeDiagnoseBlank(
      capture,
      sourceConversationId,
      view,
      agentTabId,
      bridge,
      attempts,
      result,
      deadlineAt,
    );
    if (outcome.good) return outcome.good;
    diag = ` ${outcome.diag}`;
    if (!view.alive()) return stopped;
  }
  const why = result.ok ? AE_BLANK_CAPTURE_ERROR : (result.error ?? "No browser open");
  if (!revealed) return { ok: false, error: `${why}${diag}` };
  return { ok: false, error: `Screenshot failed: ${why} ${AE_AGENT_TAB_HIDDEN_HINT}${diag}` };
}

/** Gather the diagnostic line for a persistent blank capture; for a chat that is on
 *  screen with its view attached, detach, re-attach and capture once more. Ownership
 *  (relay alive, chat on screen, agent tab selected, budget left, attach state) is
 *  re-read right before each bridge call, so a switch during an await never attaches
 *  the wrong view. */
async function aeDiagnoseBlank(
  capture: (opts?: AeCaptureOpts) => Promise<AeCaptureResult>,
  id: string,
  view: AeCaptureView,
  agentTabId: string,
  bridge: AeDiagBridge | undefined,
  attempts: number,
  last: AeCaptureResult,
  deadlineAt: number,
): Promise<{ good?: AeCaptureResult; diag: string }> {
  let hasView = "n/a";
  let url = "n/a";
  if (typeof bridge?.browserHasView === "function") {
    try {
      const r = await bridge.browserHasView(id);
      hasView = yn(!!r?.exists);
      url = yn(!!r?.url);
    } catch {
      /* stays n/a */
    }
  }
  const attachedNow = () =>
    !lastHostActive
      ? "n/a"
      : lastHostActive.id === null
        ? "none"
        : lastHostActive.id === id
          ? "same"
          : "other";
  const attached = attachedNow();
  const onScreen = () =>
    view.alive() && view.mounted() === id && !aePaneShowsOtherTab(id, agentTabId);
  // Before the detach the chat's own view must be the attached one; after it, the
  // pane may only be empty or already ours (another chat's attach means we lost).
  // The budget never blocks the attach: a detached view would leave the pane empty.
  const canDetach = () => onScreen() && Date.now() < deadlineAt && attachedNow() === "same";
  const canAttach = () =>
    onScreen() && (!lastHostActive || lastHostActive.id === null || lastHostActive.id === id);
  const failed = (r: unknown) => (r as { ok?: boolean } | undefined)?.ok === false;
  const tryAttach = async (): Promise<boolean> => {
    try {
      return !failed(await bridge?.browserSetActive?.(id));
    } catch {
      return false;
    }
  };
  let len = last.dataUrl?.length ?? 0;
  let reattach = "skipped";
  let good: AeCaptureResult | undefined;
  if (typeof bridge?.browserSetActive === "function" && canDetach()) {
    let detached = false;
    try {
      detached = !failed(await bridge.browserSetActive(null));
    } catch {
      /* treated as not detached */
    }
    if (!detached) {
      reattach = "failed";
    } else if (canAttach()) {
      let attachedOk = await tryAttach();
      if (!attachedOk && canAttach()) attachedOk = await tryAttach();
      if (!attachedOk) {
        reattach = "failed";
      } else {
        reattach = "nocapture";
        await nextFrame();
        await nextFrame();
        if (view.alive() && Date.now() < deadlineAt) {
          const r = await capture({ deadlineAt }).catch(
            (e: Error) => ({ ok: false, error: e.message }) as AeCaptureResult,
          );
          if (usable(r)) {
            good = r;
            reattach = "good";
          } else {
            reattach = "blank";
            len = r?.dataUrl?.length ?? len;
          }
        }
      }
    }
  }
  const vis =
    typeof document === "undefined" || document.visibilityState === "visible"
      ? "visible"
      : "hidden";
  const focus = typeof document !== "undefined" && document.hasFocus() ? "yes" : "no";
  const diag = `[diag attempts=${attempts} len=${len} attached=${attached} hasView=${hasView} url=${url} vis=${vis} focus=${focus} reattach=${reattach}]`;
  if (good) console.info("browser screenshot recovered after re-attach", diag);
  return { good, diag };
}
