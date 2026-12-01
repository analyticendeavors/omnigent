import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/lib/identity";
import { useAeClaudeConnectors } from "./useAeClaudeConnectors";
import { useInvalidateDetectedCredentials, useStoreCredential } from "./useHosts";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function mount(enabled: boolean) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(({ on }) => useAeClaudeConnectors("host id", { enabled: on }), {
    wrapper,
    initialProps: { on: enabled },
  });
}

const urls = () => vi.mocked(authenticatedFetch).mock.calls.map((call) => call[0]);

it("asks nothing while told not to, not even on refresh", () => {
  const { result } = mount(false);
  act(() => result.current.refresh());
  expect(authenticatedFetch).not.toHaveBeenCalled();
});

it("reads once, keeps the answer, and skips the host's cache only on refresh", async () => {
  vi.mocked(authenticatedFetch).mockImplementation(async () => Response.json({ state: "ok" }));
  const { result, rerender } = mount(true);
  await waitFor(() => expect(result.current.data?.state).toBe("ok"));
  rerender({ on: false });
  rerender({ on: true });
  expect(urls()).toEqual(["/v1/hosts/host%20id/claude-connectors"]);
  act(() => result.current.refresh());
  await waitFor(() => expect(urls()).toHaveLength(2));
  await waitFor(() => expect(result.current.isFetching).toBe(false));
  await act(async () => void (await result.current.refetch()));
  expect(urls().slice(1)).toEqual([
    "/v1/hosts/host%20id/claude-connectors?refresh=true",
    "/v1/hosts/host%20id/claude-connectors",
  ]);
});

it("reports the status of a failed read and does not retry", async () => {
  vi.mocked(authenticatedFetch).mockResolvedValue(new Response(null, { status: 504 }));
  const { result } = mount(true);
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.error).toMatchObject({ status: 504 });
  expect(authenticatedFetch).toHaveBeenCalledTimes(1);
});

function mountWithAccounts() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    () => ({
      list: useAeClaudeConnectors("one", { enabled: true }),
      store: useStoreCredential("one"),
      otherHost: useStoreCredential("two"),
      poolChanged: useInvalidateDetectedCredentials(),
    }),
    { wrapper },
  );
}

const reads = () => urls().filter((url) => String(url).includes("claude-connectors")).length;
const pick = {
  harness: "claude-native",
  kind: "claude-oauth-select",
  account_name: "example",
} as const;

it("reads again after an account change on this host or in the shared pool", async () => {
  vi.mocked(authenticatedFetch).mockImplementation(async () =>
    Response.json({ state: "ok", connectors: [], configured_harnesses: {} }),
  );
  const { result } = mountWithAccounts();
  await waitFor(() => expect(result.current.list.data).toBeDefined());
  await act(async () => void (await result.current.otherHost.mutateAsync(pick)));
  expect(reads()).toBe(1);
  await act(async () => void (await result.current.store.mutateAsync(pick)));
  await waitFor(() => expect(reads()).toBe(2));
  await waitFor(() => expect(result.current.list.isFetching).toBe(false));
  act(() => result.current.poolChanged());
  await waitFor(() => expect(reads()).toBe(3));
});

it("drops a first read still under way when the account changes", async () => {
  vi.mocked(authenticatedFetch).mockReturnValueOnce(new Promise(() => {}));
  vi.mocked(authenticatedFetch).mockImplementation(async () =>
    Response.json({ state: "ok", connectors: [], configured_harnesses: {} }),
  );
  const { result } = mountWithAccounts();
  await act(async () => void (await result.current.store.mutateAsync(pick)));
  await waitFor(() => expect(result.current.list.data).toBeDefined());
  expect(reads()).toBe(2);
});

const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const focus = () => act(() => void window.dispatchEvent(new Event("focus")));
const body = (state: string, ...statuses: string[]) => ({
  state,
  connectors: statuses.map((status) => ({ name: "example", source: "this_machine", status })),
});

it.each([
  ["not_signed_in", 2],
  ["account_unavailable", 2],
  ["ok", 1],
])("keeps a %s answer only as long as it deserves", async (state, expected) => {
  vi.useFakeTimers();
  vi.mocked(authenticatedFetch).mockImplementation(async () => Response.json(body(state)));
  const { result, rerender } = mount(true);
  await tick(10);
  expect(result.current.data?.state).toBe(state);
  const remount = async () => {
    rerender({ on: false });
    rerender({ on: true });
    await tick(10);
  };
  await tick(29_000);
  await remount();
  expect(urls()).toHaveLength(1);
  await tick(2_000);
  await remount();
  expect(urls()).toHaveLength(expected);
});

it.each([
  ["a row needing sign-in", body("ok", "connected", "needs_sign_in")],
  ["a failed row", body("ok", "failed")],
  ["a state that is not ok", body("not_signed_in")],
])("reads afresh on focus, once, for %s older than 30 s", async (_what, answer) => {
  vi.useFakeTimers();
  vi.mocked(authenticatedFetch).mockImplementation(async () => Response.json(answer));
  mount(true);
  await tick(10);
  await tick(29_000);
  focus();
  await tick(10);
  expect(urls()).toHaveLength(1);
  await tick(2_000);
  focus();
  await tick(10);
  // The new answer is fresh, so coming back again asks nothing.
  focus();
  await tick(10);
  expect(urls().slice(1)).toEqual(["/v1/hosts/host%20id/claude-connectors?refresh=true"]);
});

it("asks nothing on focus once the host cannot be asked", async () => {
  vi.useFakeTimers();
  vi.mocked(authenticatedFetch).mockImplementation(async () =>
    Response.json(body("not_signed_in")),
  );
  const { rerender } = mount(true);
  await tick(10);
  await tick(31_000);
  rerender({ on: false });
  focus();
  await tick(10);
  expect(urls()).toHaveLength(1);
});

it("leaves an all-connected answer alone on focus", async () => {
  vi.useFakeTimers();
  vi.mocked(authenticatedFetch).mockImplementation(async () =>
    Response.json(body("ok", "connected")),
  );
  mount(true);
  await tick(10);
  await tick(10 * 60_000);
  focus();
  await tick(10);
  expect(urls()).toHaveLength(1);
});
