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

  it.each([
    ["a 404", async () => new Response("{}", { status: 404 })],
    ["a network error", async () => Promise.reject(new TypeError("offline"))],
    ["a body that is not JSON", async () => new Response("<html>")],
  ])("takes %s as no view", async (_what, answer) => {
    fetched.mockImplementation(answer);
    const { result } = renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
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
