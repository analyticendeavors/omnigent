import { isCancelledError, type QueryClient } from "@tanstack/react-query";
import { getSessionSlim } from "./sessionsApi";
import type { Session } from "./types";

/**
 * Fetch the session snapshot a conversation bind needs, surviving a cancel.
 *
 * The bind shares the `["session", id]` key with `useSession` and others. A
 * `removeQueries`, `resetQueries` or cancelling `invalidateQueries` on that key
 * while the fetch is in flight rejects it with TanStack's CancelledError, which
 * says nothing about the session. Refetch directly so only a real server error
 * (a 404, a 500) reaches the caller and its "Couldn't load" screen.
 */
export async function aeFetchBindSnapshot(queryClient: QueryClient, id: string): Promise<Session> {
  const queryKey = ["session", id];
  const queryFn = (): Promise<Session> => getSessionSlim(id, { refreshState: true });
  try {
    return await queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0, retry: false });
  } catch (err) {
    if (!isCancelledError(err)) throw err;
  }
  const session = await queryFn();
  queryClient.setQueryData(queryKey, session);
  return session;
}
