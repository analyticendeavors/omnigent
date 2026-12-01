import { useEffect, useRef } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { authenticatedFetch } from "@/lib/identity";
import { ApiError } from "@/lib/sessionsApi";

export interface AeClaudeConnector {
  name: string;
  source: "claude_account" | "this_machine";
  status: "connected" | "needs_sign_in" | "failed";
}

export interface AeClaudeConnectors {
  account: { label: string; kind: "cli_login" | "token" };
  state: "ok" | "not_signed_in" | "account_unavailable";
  checked_at: string;
  account_connectors_readable: boolean;
  connectors: AeClaudeConnector[];
  truncated: boolean;
}

const FRESH_MS = 5 * 60_000;
/** Bad news is soon out of date: someone is probably fixing it. */
const BAD_NEWS_MS = 30_000;

/** One host's query, or without an id every host's. */
export const aeClaudeConnectorsKey = (hostId?: string) =>
  hostId === undefined ? ["ae-claude-connectors"] : ["ae-claude-connectors", hostId];

/** After an account change: the list belongs to the host's active account. */
export function aeInvalidateClaudeConnectors(queryClient: QueryClient, hostId?: string) {
  const queryKey = aeClaudeConnectorsKey(hostId);
  // A first read still under way began on the old account, so it is dropped, not joined.
  void queryClient
    .cancelQueries({ queryKey })
    .then(() => queryClient.invalidateQueries({ queryKey }));
}

/** The connectors Claude chats on one host can reach. A read starts Claude there. */
export function useAeClaudeConnectors(hostId: string, { enabled }: { enabled: boolean }) {
  // Set by refresh() and spent by the next read: only that one skips the host's cache.
  const force = useRef(false);
  const query = useQuery({
    queryKey: aeClaudeConnectorsKey(hostId),
    queryFn: async ({ signal }): Promise<AeClaudeConnectors> => {
      const suffix = force.current ? "?refresh=true" : "";
      force.current = false;
      const response = await authenticatedFetch(
        `/v1/hosts/${encodeURIComponent(hostId)}/claude-connectors${suffix}`,
        { signal },
      );
      if (!response.ok)
        throw new ApiError(`${response.status} ${response.statusText}`, response.status, null);
      return (await response.json()) as AeClaudeConnectors;
    },
    enabled,
    staleTime: ({ state }) => (state.data && state.data.state !== "ok" ? BAD_NEWS_MS : FRESH_MS),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const refresh = () => {
    if (!enabled || query.isFetching) return;
    force.current = true;
    void query.refetch();
  };
  // Someone coming back may have just signed in, so bad news is read again.
  const onFocus = useRef(() => {});
  onFocus.current = () => {
    // A host that cannot be asked (offline, no Claude Code) gets no request.
    if (!enabled) return;
    const { data, dataUpdatedAt, error } = query;
    // An old server has nothing newer to say.
    if (!data || (error instanceof ApiError && error.status === 501)) return;
    const attention =
      data.state !== "ok" || data.connectors.some((row) => row.status !== "connected");
    if (attention && Date.now() - dataUpdatedAt > BAD_NEWS_MS) refresh();
  };
  useEffect(() => {
    const listener = () => onFocus.current();
    window.addEventListener("focus", listener);
    return () => window.removeEventListener("focus", listener);
  }, []);
  return { ...query, refresh };
}
