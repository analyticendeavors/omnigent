import { isCancelledError, type QueryClient } from "@tanstack/react-query";
import { getSessionSlim } from "./sessionsApi";
import type { Session } from "./types";

/**
 * Fetch the session snapshot a conversation bind needs, surviving a cancel.
 *
 * The bind shares the `["session", id]` key with `useSession` and others. A
 * `removeQueries`, `resetQueries` or cancelling `invalidateQueries` on that key
 * while the fetch is in flight rejects it with TanStack's CancelledError, which
 * says nothing about the session. The first cancel retries `fetchQuery`, which
 * joins the refetch an invalidation starts; a second falls back to a direct
 * fetch. Only a real server error (a 404, a 500) reaches the caller.
 *
 * `isLive` is false once the bind is disposed: a cancel then propagates, and a
 * fallback result never touches the cache.
 */
export async function aeFetchBindSnapshot(
  queryClient: QueryClient,
  id: string,
  isLive: () => boolean,
): Promise<Session> {
  const queryKey = ["session", id];
  const queryFn = (): Promise<Session> => getSessionSlim(id, { refreshState: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // The retry runs only after a cancel, so the attempts are serial by design.
      // oxlint-disable-next-line no-await-in-loop
      return await queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0, retry: false });
    } catch (err) {
      if (!isCancelledError(err) || !isLive()) throw err;
    }
  }
  const query = queryClient.getQueryCache().find<Session>({ queryKey, exact: true });
  const updatesBefore = query?.state.dataUpdateCount;
  const session = await queryFn();
  // Seed only the entry that was there when the fallback began, and only if
  // nothing removed it or wrote newer data meanwhile.
  const current = queryClient.getQueryCache().find<Session>({ queryKey, exact: true });
  if (
    isLive() &&
    query !== undefined &&
    current === query &&
    current.state.dataUpdateCount === updatesBefore
  ) {
    queryClient.setQueryData(queryKey, session);
  }
  return session;
}
