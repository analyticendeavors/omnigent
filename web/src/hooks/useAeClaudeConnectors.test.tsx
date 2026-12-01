import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/lib/identity";
import { useAeClaudeConnectors } from "./useAeClaudeConnectors";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));
afterEach(() => {
  cleanup();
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
