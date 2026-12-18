// Credential requests (omnigent-ae, 2026-12-17), the page's side. An agent asks to run one
// operation on one service account; the owner approves one saved credential for it, and the
// broker runs it once. No value passes through here: the routes take a credential id only, and
// entering a new key is refused by the server (`import_off`) until an isolated broker exists.

import { type QueryClient, useQuery } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";
import { apiErrorFromResponse } from "@/lib/sessionsApi";

const STATES = ["open", "executing", "done", "failed", "unknown", "declined", "expired"] as const;
const MATCHES = ["matched", "ambiguous", "missing"] as const;

export type AeCredentialState = (typeof STATES)[number];
export type AeCredentialEnded = Exclude<AeCredentialState, "open" | "executing">;

/** A saved credential as the public registry shows it: labels and readiness, never a vault. */
export interface AeCredentialOption {
  id: string;
  label: string;
  ready: boolean;
  /** Why it cannot be used, in the registry's words; null when ready. */
  unreadyReason: string | null;
}

export interface AeCredentialRequest {
  id: string;
  service: string;
  account: string;
  operation: string;
  /** The agent's own words, drawn as text only; may be empty. */
  reason: string;
  state: AeCredentialState;
  match: (typeof MATCHES)[number];
  /** The unique match, when `match` is "matched". */
  matchedId: string | null;
  /** The saved credentials that fit, in the registry's words. */
  options: AeCredentialOption[];
}

/** How often a chat with an open or running request is read again. */
export const AE_CREDENTIAL_POLL_MS = 5_000;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function optionOf(raw: unknown): AeCredentialOption | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || !text(r.label)) return null;
  const ready = r.ready === true;
  return {
    id: r.id,
    label: text(r.label),
    ready,
    unreadyReason: ready ? null : text(r.unready_reason) || "not set up",
  };
}

/** One wire record, or null when a field has the wrong shape or the state is unknown. */
export function aeCredentialRequestOf(raw: unknown): AeCredentialRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const state = STATES.find((s) => s === r.state);
  const m = (r.match ?? {}) as Record<string, unknown>;
  const match = MATCHES.find((s) => s === m.status);
  if (typeof r.id !== "string" || !r.id || !state || !match) return null;
  const service = text(r.service);
  const account = text(r.account);
  const operation = text(r.operation);
  if (!service || !account || !operation) return null;
  const candidates = Array.isArray(m.candidates)
    ? m.candidates.filter((c): c is string => typeof c === "string")
    : [];
  // Only the candidates the server named, in its order: a listed credential that is not one of
  // them could never be approved.
  const known = new Map(
    (Array.isArray(r.credentials) ? r.credentials : []).flatMap((c) => {
      const o = optionOf(c);
      return o ? [[o.id, o] as const] : [];
    }),
  );
  const options = candidates.flatMap((c) => known.get(c) ?? []);
  const matchedId =
    match === "matched" && typeof m.credential_id === "string" ? m.credential_id : null;
  return {
    id: r.id,
    service,
    account,
    operation,
    reason: text(r.reason),
    state,
    // A unique match the page cannot draw is no match it can offer.
    match: match === "matched" && !options.some((o) => o.id === matchedId) ? "missing" : match,
    matchedId,
    options: match === "missing" ? [] : options,
  };
}

export const aeCredentialOpen = (r: Pick<AeCredentialRequest, "state">): boolean =>
  r.state === "open" || r.state === "executing";

// ── reading ────────────────────────────────────────────────────────────

export const aeCredentialRequestsKey = (sessionId: string) =>
  ["ae", "credential-requests", sessionId] as const;

/** A chat's requests; none when the feature is off or the chat is not the user's own. */
export async function fetchAeCredentialRequests(sessionId: string): Promise<AeCredentialRequest[]> {
  const res = await authenticatedFetch(
    `/v1/ae/sessions/${encodeURIComponent(sessionId)}/credential-requests`,
  );
  if (res.status === 404) return [];
  if (!res.ok) throw await apiErrorFromResponse(res);
  const body = (await res.json()) as { on?: unknown; requests?: unknown } | null;
  if (!body || body.on !== true || !Array.isArray(body.requests)) return [];
  return body.requests.flatMap((raw) => aeCredentialRequestOf(raw) ?? []);
}

const NONE: readonly AeCredentialRequest[] = [];

/** A chat's requests: read on open, and on a timer only while one is open or running. */
export function useAeCredentialRequests(sessionId: string): readonly AeCredentialRequest[] {
  const { data } = useQuery({
    queryKey: aeCredentialRequestsKey(sessionId),
    queryFn: () => fetchAeCredentialRequests(sessionId),
    staleTime: AE_CREDENTIAL_POLL_MS,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some(aeCredentialOpen) ? AE_CREDENTIAL_POLL_MS : false,
  });
  return data ?? NONE;
}

/** Read a chat's requests now; resolves when the answer, or its failure, is in. */
export async function reloadAeCredentialRequests(
  queryClient: QueryClient,
  sessionId: string,
): Promise<AeCredentialRequest[] | null> {
  const queryKey = aeCredentialRequestsKey(sessionId);
  await queryClient.cancelQueries({ queryKey });
  try {
    return await queryClient.fetchQuery({
      queryKey,
      queryFn: () => fetchAeCredentialRequests(sessionId),
      staleTime: 0,
      retry: false,
    });
  } catch {
    return null;
  }
}

// ── answering ──────────────────────────────────────────────────────────

/** Approve exactly one saved credential for request `id`. Throws an ApiError, or a TypeError
 *  when no answer came. */
export async function approveAeCredential(id: string, credentialId: string): Promise<void> {
  const res = await authenticatedFetch(
    `/v1/ae/credential-requests/${encodeURIComponent(id)}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential_id: credentialId }),
    },
  );
  if (!res.ok) throw await apiErrorFromResponse(res);
}

export async function declineAeCredential(id: string): Promise<void> {
  const res = await authenticatedFetch(
    `/v1/ae/credential-requests/${encodeURIComponent(id)}/decline`,
    { method: "POST" },
  );
  if (!res.ok) throw await apiErrorFromResponse(res);
}
