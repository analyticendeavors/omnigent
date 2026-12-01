import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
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

/** The connectors Claude chats on one host can reach. A read starts Claude there. */
export function useAeClaudeConnectors(hostId: string, { enabled }: { enabled: boolean }) {
  // Set by refresh() and spent by the next read: only that one skips the host's cache.
  const force = useRef(false);
  const query = useQuery({
    queryKey: ["ae-claude-connectors", hostId],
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
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const refresh = () => {
    if (!enabled || query.isFetching) return;
    force.current = true;
    void query.refetch();
  };
  return { ...query, refresh };
}
