import { isCancelledError, QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aeFetchBindSnapshot } from "./aeBindSnapshot";
import { getSessionSlim } from "./sessionsApi";
import type { Session } from "./types";

vi.mock("./sessionsApi", () => ({ getSessionSlim: vi.fn() }));

const ID = "conv_fallback";
const KEY = ["session", ID];

interface Pending {
  resolve: (session: Session) => void;
}

let client: QueryClient;
let pending: Pending[];

function session(title: string): Session {
  return { id: ID, title } as unknown as Session;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  pending = [];
  vi.mocked(getSessionSlim).mockReset();
  vi.mocked(getSessionSlim).mockImplementation(
    () =>
      new Promise<Session>((resolve) => {
        pending.push({ resolve });
      }),
  );
});

async function waitForCalls(count: number): Promise<void> {
  await vi.waitFor(() => expect(pending).toHaveLength(count));
}

/** Cancel both fetchQuery attempts so the helper reaches its direct fetch. */
async function reachFallback(
  isLive: () => boolean = () => true,
): Promise<{ result: Promise<Session> }> {
  const result = aeFetchBindSnapshot(client, ID, isLive);
  await waitForCalls(1);
  await client.cancelQueries({ queryKey: KEY });
  await waitForCalls(2);
  await client.cancelQueries({ queryKey: KEY });
  await waitForCalls(3);
  // Wrapped: an async function returning a promise would wait for it.
  return { result };
}

describe("aeFetchBindSnapshot", () => {
  it("returns the snapshot of an uncancelled fetch", async () => {
    const result = aeFetchBindSnapshot(client, ID, () => true);
    await waitForCalls(1);
    pending[0]!.resolve(session("one"));
    await expect(result).resolves.toMatchObject({ title: "one" });
    expect(vi.mocked(getSessionSlim)).toHaveBeenCalledTimes(1);
  });

  it("retries once through the cache before falling back", async () => {
    const result = aeFetchBindSnapshot(client, ID, () => true);
    await waitForCalls(1);
    await client.cancelQueries({ queryKey: KEY });
    await waitForCalls(2);
    pending[1]!.resolve(session("retried"));
    await expect(result).resolves.toMatchObject({ title: "retried" });
    expect(client.getQueryData(KEY)).toMatchObject({ title: "retried" });
  });

  it("seeds the unchanged entry after a fallback", async () => {
    const { result } = await reachFallback();
    pending[2]!.resolve(session("direct"));
    await expect(result).resolves.toMatchObject({ title: "direct" });
    expect(client.getQueryData(KEY)).toMatchObject({ title: "direct" });
  });

  it("does not recreate an entry removed while the fallback is pending", async () => {
    const { result } = await reachFallback();
    client.removeQueries({ queryKey: KEY, exact: true });
    pending[2]!.resolve(session("direct"));
    await expect(result).resolves.toMatchObject({ title: "direct" });
    expect(client.getQueryCache().find({ queryKey: KEY, exact: true })).toBeUndefined();
  });

  it("does not overwrite data written while the fallback is pending", async () => {
    const { result } = await reachFallback();
    client.setQueryData(KEY, session("newer"));
    pending[2]!.resolve(session("older"));
    await expect(result).resolves.toMatchObject({ title: "older" });
    expect(client.getQueryData(KEY)).toMatchObject({ title: "newer" });
  });

  it("does not seed after the bind is disposed", async () => {
    let live = true;
    const { result } = await reachFallback(() => live);
    live = false;
    pending[2]!.resolve(session("direct"));
    await expect(result).resolves.toMatchObject({ title: "direct" });
    expect(client.getQueryData(KEY)).toBeUndefined();
  });

  it("rethrows a cancel once the bind is disposed", async () => {
    let live = true;
    const result = aeFetchBindSnapshot(client, ID, () => live);
    await waitForCalls(1);
    live = false;
    await client.cancelQueries({ queryKey: KEY });
    const error: unknown = await result.catch((err: unknown) => err);
    expect(isCancelledError(error)).toBe(true);
    expect(pending).toHaveLength(1);
  });

  it("rethrows a server error without retrying", async () => {
    vi.mocked(getSessionSlim).mockRejectedValueOnce(new Error("404 not found"));
    await expect(aeFetchBindSnapshot(client, ID, () => true)).rejects.toThrow("404 not found");
    expect(vi.mocked(getSessionSlim)).toHaveBeenCalledTimes(1);
  });
});
