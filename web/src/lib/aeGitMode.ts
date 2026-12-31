// A chat's Git mode (omnigent-ae, 2026-12-11): how its pull requests merge. The server keeps it
// (GET and PUT /v1/ae/sessions/{id}/git-mode); the composer's split chip reads and sets it here.
// This module is the one home of the mode names, hints and footer: the chip reads them, and no
// Settings or Admin Center page repeats them.

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";

export const AE_GIT_MODES = ["ask", "ready", "main"] as const;
export type AeGitMode = (typeof AE_GIT_MODES)[number];

/** The menu's heading and the tooltip's prefix. */
export const AE_GIT_MODE_TITLE = "Git mode";

/** The words the owner sees; the server's notice line uses the same ones. */
export const AE_GIT_MODE_LABELS: Record<AeGitMode, string> = {
  ask: "Ask me to merge",
  ready: "Merge when ready",
  main: "Through to main",
};

/** The New session switch's words, after "Merges"; the full names stay its accessible names. */
export const AE_GIT_MODE_SHORT_LABELS: Record<AeGitMode, string> = {
  ask: "Ask me",
  ready: "When ready",
  main: "Through to main",
};

/** One line under each mode in the menu (at most 140 characters each). */
export const AE_GIT_MODE_HINTS: Record<AeGitMode, string> = {
  ask: "Every merge waits for you. The chat files its pull request for your look and keeps working.",
  ready:
    "Merges once green and reviewed. In omnigent-ae most pull requests change screens, so they still wait for your look.",
  main: "As Merge when ready, then follows the change through to production and checks it live.",
};

/** The menu's footer: what stops for the owner in every mode. */
export const AE_GIT_MODE_FOOTER =
  "Every mode still stops for you on screen changes, security files, flaky checks and mixed bridges.";

/** Shown in a helper chat's menu, whose mode is its lead's and cannot be set here. */
export const AE_GIT_MODE_CHILD_NOTE =
  "This helper uses its lead's Git mode. Change it on the lead chat.";

export interface AeGitModeState {
  mode: AeGitMode;
  /** True when nothing is stored and the server's default applies. */
  isDefault: boolean;
  /** The lead's session id when this chat is a family helper (read only); else null. */
  leadId: string | null;
}

export const AE_GIT_MODE_QUERY_ROOT = ["ae", "git-mode"] as const;
export const aeGitModeQueryKey = (sessionId: string) => ["ae", "git-mode", sessionId] as const;

/** The server's answer, or null when it is not one. */
export function aeGitModeOf(raw: unknown): AeGitModeState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const mode = body.mode;
  if (typeof mode !== "string" || !(AE_GIT_MODES as readonly string[]).includes(mode)) return null;
  const lead = body.lead_id;
  return {
    mode: mode as AeGitMode,
    isDefault: body.default === true,
    leadId: typeof lead === "string" && lead ? lead : null,
  };
}

const FAILED = {
  read: {
    network: "Could not reach the server to read the Git mode. Check the connection.",
    fallback: "Reading the Git mode failed",
  },
  change: {
    network:
      "Could not reach the server, so the Git mode did not change. Check the connection and try again.",
    fallback: "Changing the Git mode failed",
  },
} as const;
type Failing = keyof typeof FAILED;

/** The server's refusal sentence (`error.message` or a guard's `detail`), else a fallback. */
export async function aeGitModeErrorText(res: Response, what: Failing): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: unknown };
    detail?: unknown;
  } | null;
  const message = body?.error?.message ?? body?.detail;
  if (typeof message === "string" && message) return message;
  return `${FAILED[what].fallback} (${res.status}). Reload the page and try again.`;
}

/**
 * The server clearly refused a write (4xx), so the stored mode did not change. After a 5xx or a
 * lost answer the server may have stored it all the same.
 */
export class AeGitModeRefused extends Error {}

async function send(sessionId: string, what: Failing, init: RequestInit): Promise<Response> {
  try {
    // The browser's own session cookie; the write route refuses any bearer token.
    return await authenticatedFetch(`/v1/ae/sessions/${encodeURIComponent(sessionId)}/git-mode`, {
      ...init,
      credentials: "same-origin",
    });
  } catch {
    throw new Error(FAILED[what].network);
  }
}

/** `GET /v1/ae/sessions/{id}/git-mode`. An older server (404 with no route) shows no chip: null. */
export async function fetchAeGitMode(sessionId: string): Promise<AeGitModeState | null> {
  const res = await send(sessionId, "read", { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await aeGitModeErrorText(res, "read"));
  return aeGitModeOf(await res.json());
}

/** `PUT /v1/ae/sessions/{id}/git-mode`. Throws the server's sentence on a refusal. */
export async function setAeGitMode(
  sessionId: string,
  mode: AeGitMode,
  signal?: AbortSignal,
): Promise<AeGitModeState> {
  const res = await send(sessionId, "change", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
    signal,
  });
  if (!res.ok) {
    const text = await aeGitModeErrorText(res, "change");
    throw res.status >= 400 && res.status < 500 ? new AeGitModeRefused(text) : new Error(text);
  }
  const state = aeGitModeOf(await res.json());
  if (!state) throw new Error("The server's Git mode answer was not understood.");
  return state;
}

export function useAeGitMode(sessionId: string | null) {
  return useQuery({
    queryKey: aeGitModeQueryKey(sessionId ?? ""),
    queryFn: () => fetchAeGitMode(sessionId ?? ""),
    enabled: !!sessionId,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
    retry: false,
  });
}

/** One Git mode write: the chat it is for travels with it, never read from the current screen. */
export interface AeGitModeWrite {
  sessionId: string;
  mode: AeGitMode;
}

/**
 * Keep a write's answer for the chip. Reads of this chat already in flight are dropped first:
 * one sent before the write could land last and show the old mode. A write also marks every
 * other chat's Git mode stale: a helper reads its lead's mode, and its cached answer would
 * otherwise stay old for up to 30 seconds.
 */
export async function aeCacheGitMode(
  client: QueryClient,
  sessionId: string,
  state: AeGitModeState,
) {
  await client.cancelQueries({ queryKey: aeGitModeQueryKey(sessionId) });
  client.setQueryData(aeGitModeQueryKey(sessionId), state);
  void client.invalidateQueries({
    queryKey: AE_GIT_MODE_QUERY_ROOT,
    predicate: (query) => query.queryKey[2] !== sessionId,
  });
}

/**
 * The mode write. The chat id rides in the mutation's variables, so a reply that lands after
 * the owner moved to another chat still updates the chat it was sent for.
 */
export function useSetAeGitMode() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, mode }: AeGitModeWrite) => setAeGitMode(sessionId, mode),
    onSuccess: (state, { sessionId }) => aeCacheGitMode(client, sessionId, state),
  });
}

/** The permission word on the split chip, which is narrower: "Bypass permissions" reads "Bypass". */
export function aeSplitPermissionWord(label: string): string {
  return label === "Bypass permissions" ? "Bypass" : label;
}

/** A half of the split chip; the permission picker's trigger takes these classes inside it. */
export const AE_SPLIT_HALF_CLASS =
  "h-7 rounded-md px-1.5 hover:bg-foreground/10 dark:hover:bg-foreground/10 md:h-6";

/** The permission picker's props when it is the split chip's left half. */
export function aeSplitPermissionProps(label: string) {
  return {
    chipText: aeSplitPermissionWord(label),
    chipClassName: AE_SPLIT_HALF_CLASS,
    hideTitle: true,
  };
}
