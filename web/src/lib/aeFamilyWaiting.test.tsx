import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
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

beforeEach(() => {
  rows = [row("lead"), row("child", { "ae.orch": "lead" }), row("other")];
  lists = 0;
  fetched.mockReset();
  fetched.mockImplementation(async (input) => {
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
  return renderHook(({ waiting }) => useAeFamilyChildIds(sessionId, waiting), {
    wrapper,
    initialProps: { waiting: items },
  });
}

describe("useAeFamilyChildIds", () => {
  it("reads the list itself when none is cached, and names only the chat's children", async () => {
    const { result } = run("lead", [from("child"), from("other")]);
    await waitFor(() => expect([...result.current]).toEqual(["child"]));
    expect(lists).toBe(1);
  });

  it("reads the list again when a wait names a chat it does not hold yet", async () => {
    const { result, rerender } = run("lead", [from("child")]);
    await waitFor(() => expect([...result.current]).toEqual(["child"]));
    rows = [...rows, row("newer", { "ae.orch": "lead" })];
    rerender({ waiting: [from("child"), from("newer")] });
    await waitFor(() => expect([...result.current]).toEqual(["child", "newer"]));
    expect(lists).toBe(2);
  });

  it("reads nothing when only this chat waits, or with no chat", () => {
    const own = run("lead", [from("lead")]);
    const none = run(null, [from("child")]);
    expect([...own.result.current, ...none.result.current]).toEqual([]);
    expect(lists).toBe(0);
  });
});
