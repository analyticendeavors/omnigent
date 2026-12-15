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
 *
 * AE (issue 905, 2026-12-14, live evidence): the 0.25 shell creates a view detached and
 * only `browserSetActive(id)` attaches it, so an unattached view captures empty while
 * the pane shows another entry. Before a screenshot of the chat whose Browser pane is
 * on screen with the agent tab selected, the view is attached (idempotent in 0.25).
 * When no pane in this window shows the chat's view, a blank capture fails at once with
 * an error that says so, instead of retrying.
 *
 * AE (issue 905, 2026-12-15): after one `UnknownVizError` the 0.25 shell's next captures
 * never finish. Each one ran to the 20 s budget and came back as the shell's generic
 * "page didn't respond" text, which hid the real error. One capture call now ends after
 * `AE_CAPTURE_ATTEMPT_MS`, is not retried, and names the last error a capture gave.
 */
import { AE_BLANK_CAPTURE_ERROR, aeIsBlankCapture } from "@/lib/aeBrowserTypedAction";
import { readSessionWorkspaceState } from "@/lib/sessionWorkspaceState";

export const AE_REVEAL_RETRY_MS = 300;

/** Overall budget for one screenshot call, well under the server's 30 s action timeout. */
export const AE_CAPTURE_BUDGET_MS = 20_000;

/** Longest wait for one capture call. A working capture takes well under a second; one
 *  still pending after this never finishes. */
export const AE_CAPTURE_ATTEMPT_MS = 5_000;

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

/** How long a capture error is worth naming; each hang that names it renews it. */
export const AE_CAPTURE_ERROR_KEEP_MS = 10 * 60_000;

/** The last error a capture itself gave, per chat, so a later hang there can name it. */
const lastCaptureErrors = new Map<string, { error: string; at: number }>();

/** Test helper: forget the remembered capture errors. */
export function aeResetCaptureError(): void {
  lastCaptureErrors.clear();
}

const rememberCaptureError = (id: string, error: string): void => {
  const now = Date.now();
  for (const [key, seen] of lastCaptureErrors) {
    if (now - seen.at >= AE_CAPTURE_ERROR_KEEP_MS) lastCaptureErrors.delete(key);
  }
  lastCaptureErrors.set(id, { error, at: now });
};

const hungError = (id: string): string => {
  const seen = lastCaptureErrors.get(id);
  const known = seen && Date.now() - seen.at < AE_CAPTURE_ERROR_KEEP_MS ? seen.error : undefined;
  if (known) rememberCaptureError(id, known);
  return (
    `The desktop app did not finish the screenshot within ${AE_CAPTURE_ATTEMPT_MS / 1000} s.` +
    (known ? ` An earlier capture in this chat failed with: ${known}.` : "") +
    " browser_snapshot still reads the page."
  );
};

/** The desktop app's own timeout texts (the 0.25 shell's deadline, and aeBrowserCapture.js).
 *  They mean the capture hung, also when they arrive just ahead of the timer here. */
const SHELL_TIMEOUT = /^(the page didn't respond before|screenshot timed out after)/;

/** One capture call, ended at its own limit here too, because a shell older than the
 *  `deadlineAt` option ignores it. `hung` marks a call that gave no answer. Never throws. */
async function aeCaptureOnce(
  capture: (opts?: AeCaptureOpts) => Promise<AeCaptureResult>,
  id: string,
  deadlineAt: number,
): Promise<{ result: AeCaptureResult; hung: boolean }> {
  const until = Math.min(deadlineAt, Date.now() + AE_CAPTURE_ATTEMPT_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, until - Date.now()));
  });
  const call = async (): Promise<AeCaptureResult> => {
    try {
      return (await capture({ deadlineAt: until })) ?? { ok: false, error: "No browser open" };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  const result = await Promise.race([call(), limit]);
  clearTimeout(timer);
  if (!result || (!result.ok && SHELL_TIMEOUT.test(result.error ?? ""))) {
    return { result: { ok: false, error: hungError(id) }, hung: true };
  }
  if (usable(result)) lastCaptureErrors.delete(id);
  else if (!result.ok && result.error) rememberCaptureError(id, result.error);
  return { result, hung: false };
}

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

export const AE_NO_PANE_ERROR =
  "This chat's browser page is not shown in any Browser pane in this window, so the desktop app cannot capture it. Ask the user to open this chat's Browser pane, then call browser_screenshot again.";

type AeRel = "same" | "other" | "none";

/** Which chat the visible, active Browser pane in this window shows, against the action's
 *  chat. A pane whose rail is closed stays mounted but inactive, zero-sized or inside a
 *  closed or aria-hidden container; it never counts, so it can neither win over a visible
 *  pane of another chat nor let an attach paint a view over the wrong chat. */
function aePaneRel(id: string): AeRel {
  if (typeof document === "undefined") return "none";
  const marks = Array.from(
    document.querySelectorAll('[data-browser-pane-conversation][data-browser-pane-active="true"]'),
  )
    .filter(
      (el) =>
        el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"],[data-state="closed"]'),
    )
    .map((el) => el.getAttribute("data-browser-pane-conversation"));
  if (marks.length === 0) return "none";
  return marks.includes(id) ? "same" : "other";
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
  let hung = false;
  const attempt = async (): Promise<AeCaptureResult> => {
    attempts += 1;
    const once = await aeCaptureOnce(capture, sourceConversationId, deadlineAt);
    hung = once.hung;
    return once.result;
  };
  const mountedRel = (): AeRel => {
    const m = view.mounted();
    return m == null ? "none" : m === sourceConversationId ? "same" : "other";
  };
  // Read fresh before every bridge call: the chat on screen, its pane and its tab can change.
  const ownsPane = () =>
    view.alive() &&
    mountedRel() === "same" &&
    aePaneRel(sourceConversationId) === "same" &&
    !aePaneShowsOtherTab(sourceConversationId, agentTabId);
  const revealed = await reveal();
  if (!view.alive()) return stopped;
  // Attach before capture: only for this chat's own pane with the agent tab selected.
  let set = "skipped";
  if (typeof bridge?.browserSetActive === "function" && ownsPane()) {
    try {
      const r = (await bridge.browserSetActive(sourceConversationId)) as
        { ok?: boolean } | undefined;
      set = r?.ok === false ? "err" : "ok";
    } catch {
      set = "err";
    }
    await nextFrame();
    await nextFrame();
    if (!view.alive()) return stopped;
    // Ownership lost while attaching: do not leave this chat's view painted over another pane.
    if (!ownsPane() && lastHostActive?.id === sourceConversationId) {
      try {
        await bridge.browserSetActive(null);
      } catch {
        /* nothing more to do */
      }
    }
  }
  const ctx = { set, mounted: mountedRel() };
  let result = await attempt();
  if (usable(result)) return result;
  // Read the pane again: the user may have opened or closed it during the capture.
  if (aePaneRel(sourceConversationId) !== "same" && isBlankOk(result)) {
    // No pane here shows this chat's view: retries and a re-attach cannot help.
    const outcome = await aeDiagnoseBlank(
      capture,
      sourceConversationId,
      view,
      agentTabId,
      bridge,
      attempts,
      result,
      deadlineAt,
      ctx,
      false,
    );
    return { ok: false, error: `${AE_NO_PANE_ERROR} ${outcome.diag}` };
  }
  if (revealed && !hung && !spent()) {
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
  // A hang says nothing about the tab, so it goes back without the agent tab hint.
  if (hung || (!revealed && !isBlankOk(result))) return result;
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
      ctx,
      true,
    );
    if (outcome.good) return outcome.good;
    diag = ` ${outcome.diag}`;
    if (!view.alive()) return stopped;
    if (outcome.failed) return { ok: false, error: `${outcome.failed}${diag}` };
  }
  const why = result.ok ? AE_BLANK_CAPTURE_ERROR : (result.error ?? "No browser open");
  if (!revealed) return { ok: false, error: `${why}${diag}` };
  return { ok: false, error: `Screenshot failed: ${why} ${AE_AGENT_TAB_HIDDEN_HINT}${diag}` };
}

/** Gather the diagnostic line for a persistent blank capture; for a chat that is on
 *  screen with its view attached, detach, re-attach and capture once more. Ownership
 *  (relay alive, chat on screen, agent tab selected, budget left, attach state) is
 *  re-read right before each bridge call, so a switch during an await never attaches
 *  the wrong view. `failed` is the error of a re-attach capture that hung or was
 *  rejected, which is not a blank image. */
async function aeDiagnoseBlank(
  capture: (opts?: AeCaptureOpts) => Promise<AeCaptureResult>,
  id: string,
  view: AeCaptureView,
  agentTabId: string,
  bridge: AeDiagBridge | undefined,
  attempts: number,
  last: AeCaptureResult,
  deadlineAt: number,
  ctx: { set: string; mounted: AeRel },
  recover: boolean,
): Promise<{ good?: AeCaptureResult; failed?: string; diag: string }> {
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
    view.alive() &&
    view.mounted() === id &&
    !aePaneShowsOtherTab(id, agentTabId) &&
    aePaneRel(id) === "same";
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
  let failedCapture: string | undefined;
  const attachAndCapture = async () => {
    let attachedOk = await tryAttach();
    if (!attachedOk && canAttach()) attachedOk = await tryAttach();
    if (!attachedOk) {
      reattach = "failed";
      return;
    }
    reattach = "nocapture";
    await nextFrame();
    await nextFrame();
    if (view.alive() && Date.now() < deadlineAt) {
      const { result: r, hung } = await aeCaptureOnce(capture, id, deadlineAt);
      if (usable(r)) {
        good = r;
        reattach = "good";
      } else if (!r.ok) {
        reattach = hung ? "hung" : "error";
        failedCapture = r.error;
      } else {
        reattach = "blank";
        len = r.dataUrl?.length ?? len;
      }
    }
  };
  if (recover && typeof bridge?.browserSetActive === "function") {
    if (canDetach()) {
      let detached = false;
      try {
        detached = !failed(await bridge.browserSetActive(null));
      } catch {
        /* treated as not detached */
      }
      if (!detached) reattach = "failed";
      else if (canAttach()) await attachAndCapture();
    } else if (
      Date.now() < deadlineAt &&
      (attached === "n/a" || attached === "none") &&
      canAttach()
    ) {
      // Nothing is attached (or unknown): attach directly, no detach first.
      await attachAndCapture();
    }
  }
  const vis =
    typeof document === "undefined" || document.visibilityState === "visible"
      ? "visible"
      : "hidden";
  const focus = typeof document !== "undefined" && document.hasFocus() ? "yes" : "no";
  const diag = `[diag attempts=${attempts} len=${len} attached=${attached} hasView=${hasView} url=${url} vis=${vis} focus=${focus} reattach=${reattach} pane=${aePaneRel(id)} set=${ctx.set} mounted=${ctx.mounted}]`;
  if (good) console.info("browser screenshot recovered after re-attach", diag);
  return { good, failed: failedCapture, diag };
}
