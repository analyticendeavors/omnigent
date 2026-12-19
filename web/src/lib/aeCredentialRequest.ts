// Credential requests (omnigent-ae, rewritten 2026-12-19 for Stage 4d), the page's side. An agent
// files a request with the off-box broker; the owner approves or declines it there, from his own
// bookmark, never from this page. The page only reads how the request stands, from the box route
// below, and draws it without any link, host name or control that acts on the broker: a link in
// a chat is what a misled agent could swap for a look-alike page.

import { useQuery } from "@tanstack/react-query";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import { authenticatedFetch } from "@/lib/identity";
import { apiErrorFromResponse } from "@/lib/sessionsApi";

const OPEN_STATES = ["waiting", "running"] as const;
const ENDED_STATES = ["done", "failed", "unknown", "declined", "expired", "void"] as const;

export type AeCredentialOpenState = (typeof OPEN_STATES)[number];
export type AeCredentialEnded = (typeof ENDED_STATES)[number];
export type AeCredentialState = AeCredentialOpenState | AeCredentialEnded;

export interface AeCredentialRequest {
  /** `req-` and 16 lowercase hex characters, as the broker names it. */
  id: string;
  /** Six lowercase hex characters, the same Ref the broker's pages show. */
  ref: string;
  /** The filing reply's title, drawn as text only. */
  title: string;
  /** The agent's own words, drawn as text only and labelled as not checked; may be empty. */
  reason: string;
  state: AeCredentialState;
  /** When the broker stops waiting for the owner, in epoch milliseconds; null when unreadable. */
  expiresAt: number | null;
}

export interface AeCredentialList {
  /** False when the feature is off on this server; nothing is drawn or polled then. */
  on: boolean;
  requests: AeCredentialRequest[];
}

/** How often a chat with a waiting or running request is read again. */
export const AE_CREDENTIAL_POLL_MS = 5_000;
/** How often a chat is read for a new request while the feature is on and nothing is open.
 *  With the feature off the server says so and the chat is not read again. */
export const AE_CREDENTIAL_IDLE_POLL_MS = 15_000;

/** Tabler `device-mobile`: the owner's own device, beside the "open from your bookmark" line. */
export const AE_ICON_PHONE: AeTablerIconNode = [
  ["path", { d: "M6 5a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-14z" }],
  ["path", { d: "M11 4h2" }],
  ["path", { d: "M12 17v.01" }],
];

const REQUEST_ID = /^req-[0-9a-f]{16}$/;
const REF = /^[0-9a-f]{6}$/;

/** Web addresses in text the card shows: a scheme URL, a `www.` name, a dotted name ending in a
 *  common top-level domain, or an IPv4 address, with any path after it. The title and the reason
 *  reach the card from the agent, and the card must never show an address to follow, linked or
 *  not. File names (`release.yml`) are left alone. */
const ADDRESS = new RegExp(
  [
    String.raw`\b[a-z][a-z0-9+.-]*:\/\/\S*`,
    String.raw`\bwww\.\S+`,
    String.raw`\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|ai|co|us|uk|ms|cloud|site|xyz|info|biz|me|sh|link|page|online|azure)\b(?:[/:]\S*)?`,
    String.raw`\b\d{1,3}(?:\.\d{1,3}){3}\b(?:[/:]\S*)?`,
  ].join("|"),
  "gi",
);
export const AE_CREDENTIAL_ADDRESS_HIDDEN = "(address removed)";

/** Text with every web address replaced, so the card draws none. */
export const aeCredentialPlain = (v: string): string =>
  v.replace(ADDRESS, AE_CREDENTIAL_ADDRESS_HIDDEN);

const text = (v: unknown): string => (typeof v === "string" ? aeCredentialPlain(v.trim()) : "");

/** One wire record, or null when a field has the wrong shape or the state is unknown. */
export function aeCredentialRequestOf(raw: unknown): AeCredentialRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const state =
    OPEN_STATES.find((s) => s === r.state) ?? ENDED_STATES.find((s) => s === r.state) ?? null;
  const title = text(r.title);
  if (typeof r.request_id !== "string" || !REQUEST_ID.test(r.request_id)) return null;
  if (typeof r.ref !== "string" || !REF.test(r.ref) || !state || !title) return null;
  const expires = typeof r.expires_at === "string" ? Date.parse(r.expires_at) : Number.NaN;
  return {
    id: r.request_id,
    ref: r.ref,
    title,
    reason: text(r.reason),
    state,
    expiresAt: Number.isFinite(expires) ? expires : null,
  };
}

export const aeCredentialOpen = (r: Pick<AeCredentialRequest, "state">): boolean =>
  r.state === "waiting" || r.state === "running";

/** "9:42 left": minutes and seconds, with hours in front past one hour; never negative. */
export function aeCredentialLeft(expiresAt: number, now: number): string {
  const total = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const s = String(total % 60).padStart(2, "0");
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s} left` : `${m}:${s} left`;
}

// ── reading ────────────────────────────────────────────────────────────

export const aeCredentialRequestsKey = (sessionId: string) =>
  ["ae", "credential-requests", sessionId] as const;

const OFF: AeCredentialList = { on: false, requests: [] };
const NONE: readonly AeCredentialRequest[] = [];

/** A chat's requests; none when the feature is off, the body is malformed, or the chat is not
 *  the user's own. */
export async function fetchAeCredentialRequests(sessionId: string): Promise<AeCredentialList> {
  const res = await authenticatedFetch(
    `/v1/ae/sessions/${encodeURIComponent(sessionId)}/credential-requests`,
  );
  if (res.status === 404) return OFF;
  if (!res.ok) throw await apiErrorFromResponse(res);
  const body: unknown = await res.json().catch(() => null);
  if (typeof body !== "object" || body === null) return OFF;
  const { on, requests } = body as { on?: unknown; requests?: unknown };
  if (on !== true || !Array.isArray(requests)) return OFF;
  return { on: true, requests: requests.flatMap((raw) => aeCredentialRequestOf(raw) ?? []) };
}

/** How long until the next read: soon while a request is waiting or running, slower while the
 *  feature is on and the chat has none (an agent may file one), never while it is off. */
export function aeCredentialPollMs(
  list: AeCredentialList | undefined,
  failed = false,
): number | false {
  // A first read that failed has said nothing about the feature: try again, slowly.
  if (!list) return failed ? AE_CREDENTIAL_IDLE_POLL_MS : false;
  if (!list.on) return false;
  return list.requests.some(aeCredentialOpen) ? AE_CREDENTIAL_POLL_MS : AE_CREDENTIAL_IDLE_POLL_MS;
}

/** A chat's requests: read on open, then on the timer above while the page is visible. */
export function useAeCredentialRequests(sessionId: string): readonly AeCredentialRequest[] {
  const { data } = useQuery({
    queryKey: aeCredentialRequestsKey(sessionId),
    queryFn: () => fetchAeCredentialRequests(sessionId),
    staleTime: AE_CREDENTIAL_POLL_MS,
    retry: false,
    refetchInterval: (query) =>
      aeCredentialPollMs(query.state.data, query.state.status === "error"),
  });
  return data?.requests ?? NONE;
}

// ── hiding, in this browser only ───────────────────────────────────────

/** Request ids the owner hid in this browser. Nothing is sent anywhere; the broker is unchanged. */
const HIDDEN_KEY = "ae.credentialHidden";
/** The newest ids kept, so the list never grows without end. */
const HIDDEN_CAP = 200;

export function aeCredentialHiddenIds(): Set<string> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/** Hide one request in this browser. A storage that refuses the write (a private window) still
 *  hides it until the page reloads, as the caller keeps its own copy. */
export function aeCredentialHide(id: string): void {
  const ids = [...aeCredentialHiddenIds()].filter((v) => v !== id);
  ids.push(id);
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(ids.slice(-HIDDEN_CAP)));
  } catch {
    // Kept in memory only; see above.
  }
}
