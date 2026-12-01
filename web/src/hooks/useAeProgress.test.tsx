import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { AE_PROGRESS_SAMPLE } from "@/components/aeProgress/aeProgressSample";
import { authenticatedFetch } from "@/lib/identity";
import { useChatStore } from "@/store/chatStore";
import { createInitialConversationState } from "@/store/conversationState";
import { useAeProgress } from "./useAeProgress";

const CONV = "conv_progress_hook";
const fetched = vi.mocked(authenticatedFetch);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  fetched.mockReset();
  useChatStore.setState({ ...createInitialConversationState(), conversationId: CONV });
});
afterEach(() => {
  cleanup();
  useChatStore.setState({ ...createInitialConversationState(), conversationId: null });
});

describe("useAeProgress", () => {
  it("reads the session's view", async () => {
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    const { result } = renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(result.current.data?.counts.total).toBe(7));
    expect(fetched).toHaveBeenCalledWith(`/v1/ae/sessions/${CONV}/progress`);
  });

  it.each([401, 403, 404])("takes a %i as no view", async (status) => {
    fetched.mockImplementation(async () => new Response("{}", { status }));
    const { result } = renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it.each([
    ["a 500", async () => new Response("{}", { status: 500 })],
    ["a network error", async () => Promise.reject(new TypeError("offline"))],
    ["a body that is not JSON", async () => new Response("<html>")],
    ["a body that is not a view", async () => Response.json(null)],
  ])("keeps the last good view through %s", async (_what, failure) => {
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    const { result } = renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(result.current.data?.counts.total).toBe(7));
    fetched.mockImplementation(failure);
    // The refetch's own answer: the rendered result skips fields it never read.
    const after = await act(() => result.current.refetch());
    expect(after.isError).toBe(true);
    expect(after.data?.counts.total).toBe(7);
  });

  it.each([
    ["stops the timer after a 404", 404, 1],
    ["keeps the timer after a good read", 200, 3],
  ])("%s", async (_what, status, reads) => {
    vi.useFakeTimers();
    try {
      // A finished chat polls once a minute.
      const idle = { ...AE_PROGRESS_SAMPLE, counts: { done: 7, running: 0, total: 7 } };
      fetched.mockImplementation(async () => Response.json(idle, { status }));
      renderHook(() => useAeProgress(CONV), { wrapper });
      await act(() => vi.advanceTimersByTimeAsync(125_000));
      expect(fetched).toHaveBeenCalledTimes(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads nothing without a session or while off", () => {
    renderHook(() => useAeProgress(null), { wrapper });
    renderHook(() => useAeProgress(CONV, false), { wrapper });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reads again when the open chat's status or to-dos change", async () => {
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
    act(() => useChatStore.setState({ sessionStatus: "running" }));
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    act(() => useChatStore.setState({ todos: [] }));
    // The second change inside two seconds waits out the throttle.
    expect(fetched).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(3), { timeout: 4000 });
  });
});
