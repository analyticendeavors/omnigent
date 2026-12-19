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

/** File extensions a dotted word may end in and still be a file name, not a host (`deploy.sh`,
 *  `Node.js`). Any other letters-only last label counts as a top-level domain. */
const FILE_EXTENSIONS = new Set(
  (
    "sh py ts tsx js jsx mjs json yml yaml md txt csv toml lock html css ps1 zip png jpg svg mov " +
    "patch log sql xml pdf"
  ).split(" "),
);

/** Web addresses in text the card shows, matched after `aePlainText` has normalised it: a scheme
 *  URL (`hxxp://` too), a `www.` name, a bracketed IPv6 literal, any word with an `xn--` label,
 *  an IPv4 address, a dotted name (decided by `isAddress`), and a bare `host:port`. */
const LABEL = String.raw`[\p{L}\p{N}_-]+`;
const NOT_AFTER = String.raw`(?<![\p{L}\p{N}_-])`;
const ADDRESS = new RegExp(
  [
    String.raw`${NOT_AFTER}[a-z][a-z0-9+.-]*:\/\/\S*`,
    String.raw`${NOT_AFTER}www\.\S+`,
    String.raw`\[[0-9a-f:.]*:[0-9a-f:.]*\](?::\d+)?\S*`,
    String.raw`\S*${NOT_AFTER}xn--\S*`,
    String.raw`${NOT_AFTER}\d{1,3}(?:\.\d{1,3}){3}(?![\p{N}])(?:[/:]\S*)?`,
    String.raw`(${NOT_AFTER}(?:${LABEL}\.)+${LABEL}(?::\d{1,5})?(?:\/\S*)?)`,
    String.raw`${NOT_AFTER}\p{L}[\p{L}\p{N}-]*:\d{2,5}(?![\p{N}])(?:\/\S*)?`,
  ].join("|"),
  "giu",
);
export const AE_CREDENTIAL_ADDRESS_HIDDEN = "(address removed)";

/** Whether a dotted word is a host: with a port or a path, or a last label of two or more letters
 *  that is not a file extension. `0.18.0`, `e.g` and `deploy.sh` are not. */
function isAddress(word: string): boolean {
  if (/:\d|\//.test(word)) return true;
  const last = word.split(".").at(-1)!.toLowerCase();
  return /^\p{L}{2,}$/u.test(last) && !FILE_EXTENSIONS.has(last);
}

/** Every web address replaced, so the card draws none, linked or not. */
export const aeCredentialPlain = (v: string): string =>
  v.replace(ADDRESS, (match: string, dotted: string | undefined) =>
    dotted !== undefined && !isAddress(dotted) ? match : AE_CREDENTIAL_ADDRESS_HIDDEN,
  );

/** The same text a reader sees, in the form the address match can trust: compatibility forms
 *  folded (fullwidth letters and dots), ideographic full stops and defanged `[.]` and `[:]` turned
 *  back into `.` and `:`, every format and bidi control removed (zero-width spaces, joiners,
 *  overrides, isolates, the byte-order mark), and every run of whitespace one space. Dots with
 *  spaces around them ("a . b . net") are not joined; the docs list that as a residual. */
function aePlainText(v: string): string {
  return v
    .normalize("NFKC")
    .replace(/[\u3002\uff61]/g, ".")
    .replace(/[[({]\.[\])}]/g, ".")
    .replace(/\[:\]/g, ":")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The longest title and reason drawn, in characters; a longer one ends in "…". */
export const AE_CREDENTIAL_TITLE_MAX = 120;
export const AE_CREDENTIAL_REASON_MAX = 500;

/** Text from the box, made safe to draw: plain, every address removed, at most `max` characters. */
export function aeCredentialText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const chars = Array.from(aeCredentialPlain(aePlainText(v)));
  return chars.length <= max
    ? chars.join("")
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

/** `expires_at` as the box sends it, epoch seconds, or an ISO 8601 string; epoch milliseconds out. */
function expiresMs(v: unknown): number | null {
  const ms = typeof v === "number" ? v * 1000 : typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

/** One wire record, or null when a field has the wrong shape or the state is unknown. */
export function aeCredentialRequestOf(raw: unknown): AeCredentialRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const state =
    OPEN_STATES.find((s) => s === r.state) ?? ENDED_STATES.find((s) => s === r.state) ?? null;
  const title = aeCredentialText(r.title, AE_CREDENTIAL_TITLE_MAX);
  if (typeof r.request_id !== "string" || !REQUEST_ID.test(r.request_id)) return null;
  if (typeof r.ref !== "string" || !REF.test(r.ref) || !state || !title) return null;
  return {
    id: r.request_id,
    ref: r.ref,
    title,
    reason: aeCredentialText(r.reason, AE_CREDENTIAL_REASON_MAX),
    state,
    expiresAt: expiresMs(r.expires_at),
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
