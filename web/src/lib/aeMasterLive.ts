// The master chat's live status card data (omnigent-ae, 2026-12-03): the JSON of
// `GET /v1/ae/fleet-state?view=card` (`ae_omni_policies.brief_card.live_view`). The read marks
// nothing seen and never moves the check-in gate, so polling it cannot hide news from the model.
// The view is data only: every string is drawn as a plain text node, and a link exists only for
// a GitHub pull request address or the box's own `/c/<id>` path. Anything else shows as text.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAeRoles } from "@/hooks/useAeRoles";
import { parseAePrUrl } from "@/lib/aePrs";
import { authenticatedFetch } from "@/lib/identity";
import { useAeMasterChatIdIfCached } from "@/lib/aeMasterCard";

export const AE_LIVE_QUERY_KEY = ["ae", "fleet-state", "card"] as const;
export const AE_LIVE_REFETCH_MS = 60_000;
const COLLAPSED_KEY = "ae.masterLiveCard.collapsed";
const SESSION_ID = /^[0-9a-f]{32}$/;
const TITLE_CAP = 80;

export type AeLiveCi = "pass" | "fail" | "pending" | "unknown";

export interface AeLiveStopped {
  id: string;
  title: string;
}
export interface AeLivePull {
  /** Null unless the address is a GitHub pull request address. */
  url: string | null;
  n: number;
  ci: AeLiveCi;
}
export interface AeLiveCardData {
  asOf: string | null;
  working: { n: number; limit: number; over: boolean };
  stopped: AeLiveStopped[];
  stoppedMore: number;
  deploy: {
    held: boolean;
    until: string | null;
    running: string | null;
    merged: AeLivePull[];
    mergedMore: number;
  };
  prs: AeLivePull[];
  prsMore: number;
  waiting: number;
  /** Reads that failed, in the server's words: the counts above may be low. */
  sources: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;
const str = (v: unknown, cap: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, cap) : null;

/** The address the card may link a pull request to: a github.com pull request, nothing else. */
export function aeLivePrLink(url: unknown): string | null {
  return typeof url === "string" && parseAePrUrl(url) ? url.trim() : null;
}

/** The box's own path for a session, built from a 32 hex id; null for anything else. */
export function aeLiveSessionPath(id: unknown): string | null {
  return typeof id === "string" && SESSION_ID.test(id) ? `/c/${id}` : null;
}

function pulls(raw: unknown): AeLivePull[] {
  if (!Array.isArray(raw)) return [];
  const out: AeLivePull[] = [];
  for (const item of raw) {
    if (!isObj(item) || !Number.isInteger(item.n) || (item.n as number) < 1) continue;
    const ci =
      item.ci === "pass" || item.ci === "fail" || item.ci === "pending" ? item.ci : "unknown";
    out.push({ url: aeLivePrLink(item.url), n: item.n as number, ci });
  }
  return out;
}

/** The card data from the server's JSON, or null unless the version and the shape are known. */
export function aeLiveCardOf(raw: unknown): AeLiveCardData | null {
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.working) || !isObj(raw.deploy)) return null;
  const stopped: AeLiveStopped[] = [];
  for (const s of Array.isArray(raw.stopped) ? raw.stopped : []) {
    if (!isObj(s) || !aeLiveSessionPath(s.id)) continue;
    stopped.push({ id: s.id as string, title: str(s.t, TITLE_CAP) ?? "A session" });
  }
  const d = raw.deploy;
  return {
    asOf: str(raw.as_of, 40),
    working: {
      n: count(raw.working.n),
      limit: count(raw.working.limit),
      over: raw.working.over === true,
    },
    stopped,
    stoppedMore: count(raw.stopped_more),
    deploy: {
      held: d.held === true,
      until: str(d.until, 40),
      running: str(d.running, 40),
      merged: pulls(d.merged),
      mergedMore: count(d.merged_more),
    },
    prs: pulls(raw.prs),
    prsMore: count(raw.prs_more),
    waiting: count(raw.waiting),
    sources: (Array.isArray(raw.sources) ? raw.sources : [])
      .map((x) => str(x, 100))
      .filter((x): x is string => x !== null)
      .slice(0, 5),
  };
}

/** `HH:MM` in the viewer's zone for the server's ISO time, or null. */
export function aeLiveClock(asOf: string | null): string | null {
  const t = asOf ? new Date(asOf) : null;
  if (!t || Number.isNaN(t.getTime())) return null;
  return t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export async function fetchAeLiveCard(): Promise<AeLiveCardData | null> {
  const res = await authenticatedFetch("/v1/ae/fleet-state?view=card", { method: "GET" });
  if (res.status === 404 || res.status === 422) return null; // an older server has no card view
  if (!res.ok) throw new Error(`Reading the live card failed (${res.status}).`);
  return aeLiveCardOf(await res.json());
}

/**
 * The live card's data while `conversationId` is the owner's cached master chat and the Live
 * card setting is on: read every 60 seconds and when the window gains focus. Anywhere else the
 * data is undefined (a cached card never shows in another chat) and the poll is off. It never
 * polls `/v1/ae/master-chat` itself.
 */
export function useAeLiveCard(conversationId: string | null | undefined) {
  const masterId = useAeMasterChatIdIfCached();
  const roles = useAeRoles();
  const switchedOn = roles.data?.master_alerts !== false;
  const on = Boolean(conversationId) && conversationId === masterId && switchedOn;
  const query = useQuery({
    queryKey: AE_LIVE_QUERY_KEY,
    queryFn: fetchAeLiveCard,
    enabled: on,
    refetchInterval: on ? AE_LIVE_REFETCH_MS : false,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
  return { ...query, data: on ? query.data : undefined };
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Collapsed to one summary line, remembered on this device. */
export function useAeLiveCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const set = (next: boolean) => {
    setCollapsed(next);
    try {
      if (next) window.localStorage.setItem(COLLAPSED_KEY, "1");
      else window.localStorage.removeItem(COLLAPSED_KEY);
    } catch {
      // Private mode: the choice lasts until the page closes.
    }
  };
  return [collapsed, set];
}

/** The label of the one Resume button: it resumes every stopped session the card lists. */
export function aeLiveResumeLabel(shown: number, more: number): string {
  if (shown <= 1) return "Resume";
  if (more > 0) return `Resume ${shown}`;
  return shown === 2 ? "Resume both" : "Resume all";
}

/**
 * The collapsed line's fields, most important first; the card drops whole fields that do not
 * fit. A failed read's warning comes first so no width can drop it and leave counts that look
 * complete.
 */
export function aeLiveSummaryFields(card: AeLiveCardData): string[] {
  const fields: string[] = [];
  if (card.sources.length > 0) fields.push("Counts may be low");
  fields.push(
    card.working.limit > 0
      ? `Working ${card.working.n} of ${card.working.limit}`
      : `Working ${card.working.n}`,
  );
  const stopped = card.stopped.length + card.stoppedMore;
  if (stopped > 0) fields.push(`${stopped} stopped`);
  if (card.waiting > 0) fields.push(`${card.waiting} waiting`);
  fields.push(card.deploy.held ? "deploy held" : "deploy open");
  const prs = card.prs.length + card.prsMore;
  if (prs > 0) fields.push(`${prs} PR${prs === 1 ? "" : "s"}`);
  return fields;
}

/** The whole collapsed line as one string. */
export function aeLiveSummary(card: AeLiveCardData): string {
  return aeLiveSummaryFields(card).join(" · ");
}
