// Secret requests (omnigent-ae, 2026-12-16), the page's side. An agent asks for a key by name;
// the chat's owner pastes it into the card and it goes to the vault in one request. The value is
// an argument of `saveAeSecret` and nothing else here: never a query key, a cache entry, a
// mutation (React Query keeps a mutation's variables), an error or a log line.

import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { aeJumpToCard } from "@/lib/aeJumpToCard";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import { type AeWaitingItem, useAeWaitingShown } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { authenticatedFetch } from "@/lib/identity";
import { apiErrorFromResponse } from "@/lib/sessionsApi";

const OPEN_STATES = ["open", "saving"] as const;
const ENDED_STATES = ["stored", "declined", "expired", "unknown"] as const;

export type AeSecretEnded = (typeof ENDED_STATES)[number];
export type AeSecretState = (typeof OPEN_STATES)[number] | AeSecretEnded;

export interface AeSecretRequest {
  id: string;
  name: string;
  /** The agent's own words, drawn as text only; may be empty. */
  reason: string;
  state: AeSecretState;
  /** The saved key this one replaces, or null for a new name. Epoch seconds. */
  replaces: { updatedAt: number | null } | null;
  askedAt: number;
  endedAt: number | null;
}

/** How often a chat with an open request is read again. */
export const AE_SECRET_POLL_MS = 5_000;
/** How long an ended request stays at the end of the chat when its posted line is not there yet. */
const TELL_MS = 10 * 60_000;
/** The waiting list's kind, and its item id's prefix. */
const WAITING_PREFIX = "secret:";

export const AE_ICON_KEY: AeTablerIconNode = [
  ["path", { d: "M4 15a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" }],
  ["path", { d: "M11 12l8 -8" }],
  ["path", { d: "M16 7l3 3" }],
];
export const AE_ICON_LOCK: AeTablerIconNode = [
  ["path", { d: "M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2" }],
  ["path", { d: "M8 11v-3a4 4 0 0 1 8 0v3" }],
];
export const AE_ICON_INFO: AeTablerIconNode = [
  ["path", { d: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" }],
  ["path", { d: "M12 8v.01" }],
  ["path", { d: "M12 11v5" }],
];

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One wire record, or null when a field has the wrong shape or the state is unknown. */
export function aeSecretRequestOf(raw: unknown): AeSecretRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const state = [...OPEN_STATES, ...ENDED_STATES].find((s) => s === r.state);
  if (typeof r.id !== "string" || !r.id || typeof r.name !== "string" || !r.name) return null;
  if (!state || !isTime(r.asked_at)) return null;
  const replaces = r.replaces as { updated_at?: unknown } | null | undefined;
  return {
    id: r.id,
    name: r.name,
    reason: typeof r.reason === "string" ? r.reason.trim() : "",
    state,
    replaces: replaces
      ? { updatedAt: isTime(replaces.updated_at) ? replaces.updated_at : null }
      : null,
    askedAt: r.asked_at,
    endedAt: isTime(r.ended_at) ? r.ended_at : null,
  };
}

export const aeSecretOpen = (request: Pick<AeSecretRequest, "state">): boolean =>
  request.state === "open" || request.state === "saving";

/** Ended a moment ago: its row stands at the end of the chat until the posted line is there. */
export const aeSecretJustEnded = (request: AeSecretRequest): boolean =>
  !aeSecretOpen(request) && Date.now() - (request.endedAt ?? 0) * 1000 < TELL_MS;

/** "Apr 23", with the year when it is not this one. */
export function aeSecretDay(epochS: number, now = new Date()): string {
  const day = new Date(epochS * 1000);
  return day.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** What follows the name in an ended request's row; `unknown` also has words before it. */
export const AE_SECRET_ENDED: Record<AeSecretEnded, { before: string; after: string }> = {
  stored: { before: "", after: " is in the vault. This chat never saw it." },
  declined: { before: "", after: ": not now." },
  expired: { before: "", after: ": the request expired after a day." },
  unknown: {
    before: "Not sure ",
    after: " was stored. Check the vault before asking again.",
  },
};

// The server's exact lines (`secret_request.py` result_text), so a typed look-alike with other
// words stays a message. The name is the vault's own rule: letters, digits and dashes.
const RESULT_START = "Secret request result (";
const NAME = "([A-Za-z0-9-]{1,127})";
const RESULTS: readonly [AeSecretEnded, RegExp][] = [
  ["stored", new RegExp(`^stored\\. ${NAME} is in the vault; [^\\n]+$`)],
  ["declined", new RegExp(`^declined\\. ${NAME} was not stored\\. [^\\n]+$`)],
  ["expired", new RegExp(`^expired\\. ${NAME} was not stored; [^\\n]+$`)],
  ["unknown", new RegExp(`^unknown\\. Not sure ${NAME} was stored; [^\\n]+$`)],
];

/** The ending a posted result line tells, or null for any other message. */
export function parseAeSecretResult(
  text: string,
): { id: string; name: string; state: AeSecretEnded } | null {
  const line = /^Secret request result \(([A-Za-z0-9_-]+)\): (.+)$/.exec(text.trim());
  if (!line) return null;
  for (const [state, pattern] of RESULTS) {
    const name = pattern.exec(line[2]!)?.[1];
    if (name) return { id: line[1]!, name, state };
  }
  return null;
}

/** True when a chat line is the posted result of request `id`. */
export const aeIsSecretResultOf = (text: string, id: string): boolean =>
  text.startsWith(`${RESULT_START}${id}):`);

// ── reading ────────────────────────────────────────────────────────────

export const aeSecretRequestsKey = (sessionId: string) =>
  ["ae", "secret-requests", sessionId] as const;

/** A chat's requests, newest first; none when the chat is not the user's own. */
export async function fetchAeSecretRequests(sessionId: string): Promise<AeSecretRequest[]> {
  const res = await authenticatedFetch(
    `/v1/ae/sessions/${encodeURIComponent(sessionId)}/secret-requests`,
  );
  if (res.status === 404) return [];
  if (!res.ok) throw await apiErrorFromResponse(res);
  const body = (await res.json()) as { requests?: unknown } | null;
  if (!body || !Array.isArray(body.requests)) return [];
  return body.requests.flatMap((raw) => aeSecretRequestOf(raw) ?? []);
}

const NONE: readonly AeSecretRequest[] = [];

/**
 * A chat's requests: read on open, again when the waiting list's requests for this chat change,
 * and on a timer only while one is open.
 */
export function useAeSecretRequests(sessionId: string): readonly AeSecretRequest[] {
  const queryClient = useQueryClient();
  const listed = (useAeWaitingShown() ?? [])
    .filter((item) => item.kind === "secret" && item.session_id === sessionId)
    .map((item) => item.id)
    .join(",");
  const { data } = useQuery({
    queryKey: aeSecretRequestsKey(sessionId),
    queryFn: () => fetchAeSecretRequests(sessionId),
    staleTime: AE_SECRET_POLL_MS,
    retry: false,
    refetchInterval: (query) =>
      listed || query.state.data?.some(aeSecretOpen) ? AE_SECRET_POLL_MS : false,
  });
  const seen = useRef(listed);
  useEffect(() => {
    if (seen.current === listed) return;
    seen.current = listed;
    void queryClient.invalidateQueries({ queryKey: aeSecretRequestsKey(sessionId) });
  }, [sessionId, listed, queryClient]);
  return data ?? NONE;
}

/** Read a chat's requests now; resolves when the answer, or its failure, is in. */
export async function reloadAeSecretRequests(
  queryClient: QueryClient,
  sessionId: string,
): Promise<AeSecretRequest[] | null> {
  void queryClient.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  const queryKey = aeSecretRequestsKey(sessionId);
  // A read that left before the save would bring the old state back.
  await queryClient.cancelQueries({ queryKey });
  try {
    return await queryClient.fetchQuery({
      queryKey,
      queryFn: () => fetchAeSecretRequests(sessionId),
      staleTime: 0,
      retry: false,
    });
  } catch {
    return null;
  }
}

// ── answering ──────────────────────────────────────────────────────────

/** Send the value to the vault once. Throws an ApiError, or a TypeError when no answer came. */
export async function saveAeSecret(
  request: Pick<AeSecretRequest, "id" | "name">,
  value: string,
  confirmReplace: boolean,
): Promise<void> {
  const res = await authenticatedFetch(
    `/v1/ae/secret-requests/${encodeURIComponent(request.id)}/save`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: request.name, value, confirm_replace: confirmReplace }),
    },
  );
  if (!res.ok) throw await apiErrorFromResponse(res);
}

export async function declineAeSecret(id: string): Promise<void> {
  const res = await authenticatedFetch(`/v1/ae/secret-requests/${encodeURIComponent(id)}/decline`, {
    method: "POST",
  });
  if (!res.ok) throw await apiErrorFromResponse(res);
}

// ── the way to the card ────────────────────────────────────────────────

/** A request whose chat is being opened from a list; its card takes the jump when it mounts. */
let wanted: string | null = null;

const findCard = (id: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-ae-secret]")].find(
    (el) => el.dataset.aeSecret === id,
  );

function jump(id: string): void {
  aeJumpToCard(() => findCard(id));
  findCard(id)?.focus({ preventScroll: true });
}

/** Bring a waiting item's card into view, now or as soon as its chat has drawn it. */
export function aeOpenSecretCard(item: Pick<AeWaitingItem, "id">): void {
  const id = item.id.slice(WAITING_PREFIX.length);
  if (findCard(id)) jump(id);
  else wanted = id;
}

/** Called by a card as it mounts. */
export function aeSecretCardMounted(id: string): void {
  if (wanted !== id) return;
  wanted = null;
  jump(id);
}
