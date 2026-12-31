// The extra hosts an extension page may open (omnigent-ae patch, 2026-12-31):
// `hosts` from `GET /v1/ae/link-hosts`, the server's `AE_LINK_HOSTS`. It is read
// before any click, because a fetch inside the click would trip the pop-up
// blocker. Until it has loaded, and when it fails or is malformed, the list is
// empty, so only .gov hosts open (`isAeOfficialSiteUrl` in `aeExternalUrls.ts`).
// An open page reads it again, so a dropped host closes and a failed read heals.

import { type QueryClient, useQuery } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";

export const AE_LINK_HOSTS_QUERY_KEY = ["ae", "link-hosts"] as const;

export const AE_LINK_HOSTS_MAX = 32;
const REFETCH_MS = 5 * 60_000;
const REFETCH_AFTER_FAILURE_MS = 30_000;
// A whole host name of two or more labels; the last starts with a letter, so no
// IP address passes, and has at least two characters.
const LINK_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/;

function isLinkHost(host: unknown): host is string {
  return (
    typeof host === "string" &&
    host.length <= 253 &&
    LINK_HOST.test(host) &&
    !host.split(".").some((label) => label.startsWith("xn--"))
  );
}

/** An answer's `hosts`; none when it is no list, too long, or holds a malformed entry. */
export function parseAeLinkHosts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > AE_LINK_HOSTS_MAX) return [];
  return value.every(isLinkHost) ? value : [];
}

async function fetchAeLinkHosts(): Promise<string[]> {
  const res = await authenticatedFetch("/v1/ae/link-hosts", { method: "GET" });
  if (!res.ok) throw new Error(`GET /v1/ae/link-hosts answered ${res.status}`);
  const answer = (await res.json()) as { hosts?: unknown } | null;
  return parseAeLinkHosts(answer?.hosts);
}

/** Load the list while an extension page is open. */
export function useAeLinkHosts(): void {
  useQuery({
    queryKey: AE_LINK_HOSTS_QUERY_KEY,
    queryFn: fetchAeLinkHosts,
    staleTime: 60_000,
    refetchInterval: (query) =>
      query.state.status === "error" ? REFETCH_AFTER_FAILURE_MS : REFETCH_MS,
    retry: false,
  });
}

/** The loaded list, or none while it is not loaded or its last read failed. */
export function readAeLinkHosts(queryClient: QueryClient): readonly string[] {
  const state = queryClient.getQueryState<string[]>(AE_LINK_HOSTS_QUERY_KEY);
  return state?.status === "success" ? (state.data ?? []) : [];
}
