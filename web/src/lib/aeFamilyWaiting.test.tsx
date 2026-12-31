import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", async (original) => ({
  ...(await original<object>()),
  authenticatedFetch: vi.fn(),
}));

import { useAeFamilyChildIds } from "@/lib/aeFamilyWaiting";
import { authenticatedFetch } from "@/lib/identity";
import type { AeWaitingItem } from "@/lib/aeWaitingCards";

const fetched = vi.mocked(authenticatedFetch);
const row = (id: string, labels: Record<string, string> = {}) => ({ id, labels, updated_at: 1 });
const from = (session_id: string) => ({ id: `card_${session_id}`, session_id }) as AeWaitingItem;

let rows = [row("lead")];
let lists = 0;
// Chats the single-session read knows, and every id it was asked for.
let alone: Record<string, Record<string, string>> = {};
let reads: string[] = [];

beforeEach(() => {
  rows = [row("lead"), row("child", { "ae.orch": "lead" }), row("other")];
  lists = 0;
  alone = {};
  reads = [];
  fetched.mockReset();
  fetched.mockImplementation(async (input) => {
    const one = /\/v1\/sessions\/([^/?]+)\?/.exec(String(input))?.[1];
    if (one) {
      reads.push(one);
      const labels = alone[one];
      return labels
        ? Response.json({ id: one, labels, items: [] })
        : new Response("{}", { status: 404 });
    }
    if (!String(input).includes("/v1/sessions?")) return new Response("{}", { status: 404 });
    lists += 1;
    return Response.json({ data: rows, has_more: false, last_id: null });
  });
});
afterEach(cleanup);

function run(sessionId: string | null, items: AeWaitingItem[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(({ waiting }) => useAeFamilyChildIds(sessionId, waiting), {
    wrapper,
    initialProps: { waiting: items },
  });
  return { ...hook, client };
}

describe("useAeFamilyChildIds", () => {
  it("reads the list itself when none is cached, and names only the chat's children", async () => {
    const { result } = run("lead", [from("child"), from("other")]);
    await waitFor(() => expect([...result.current]).toEqual(["child"]));
    expect(lists).toBe(1);
  });

  it("reads a waiting chat no list page holds on its own, never the list again", async () => {
    alone = { older: { "ae.orch": "lead" } };
    const { result } = run("lead", [from("child"), from("older")]);
    await waitFor(() => expect([...result.current]).toEqual(["child", "older"]));
    expect(lists).toBe(1);
    expect(reads).toEqual(["older"]);
  });

  it("reads an unrelated or unreadable chat once, and never names it", async () => {
    alone = { stray: { "ae.orch": "conv_elsewhere" } };
    const waiting = [from("child"), from("stray"), from("gone")];
    const { result, rerender } = run("lead", waiting);
    await waitFor(() => expect(reads).toHaveLength(2));
    // A later poll, and one that drops a wait and brings it back, ask for nothing again.
    rerender({ waiting: [from("child")] });
    rerender({ waiting: [...waiting] });
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 50);
        }),
    );
    expect([...result.current]).toEqual(["child"]);
    expect(reads.sort()).toEqual(["gone", "stray"]);
    expect(lists).toBe(1);
  });

  it("reads nothing when only this chat waits, or with no chat", () => {
    const own = run("lead", [from("lead")]);
    const none = run(null, [from("child")]);
    expect([...own.result.current, ...none.result.current]).toEqual([]);
    expect(lists).toBe(0);
  });

  // The message box re-renders on every key, and each of its queries then tells the whole cache.
  // Rescanning the cache on those made typing slower the longer a chat stayed open.
  it("rescans the cache for its own lists only, not for other queries or observer events", async () => {
    const { client, result } = run("lead", [from("child")]);
    await waitFor(() => expect([...result.current]).toEqual(["child"]));
    const cache = client.getQueryCache();
    const scans = vi.spyOn(cache, "findAll");
    const list = cache.find({ queryKey: ["conversations"], exact: false })!;
    act(() => {
      for (let i = 0; i < 50; i += 1) {
        client.setQueryData(["ae-pr", "repo", i], { i });
        cache.notify({ type: "observerResultsUpdated", query: list });
      }
    });
    expect(scans).not.toHaveBeenCalled();
    // A real change to the list still lands.
    act(() => {
      client.setQueryData(list.queryKey, {
        pages: [{ data: [...rows, row("late", { "ae.orch": "lead" })] }],
        pageParams: [undefined],
      });
    });
    expect([...result.current]).toEqual(["child", "late"]);
  });
});
