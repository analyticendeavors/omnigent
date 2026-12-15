import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { AE_PROGRESS_SAMPLE } from "@/components/aeProgress/aeProgressSample";
import { authenticatedFetch } from "@/lib/identity";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";
import { createInitialConversationState } from "@/store/conversationState";
import { aeProgressQueryKey, useAeProgress } from "./useAeProgress";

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

  const toolBlocks = (name: string, callId: string, done: boolean) => {
    const ctx = { responseId: "resp_1" };
    const call = { type: "tool_group", ctx, executions: [{ name, callId }] };
    const result = { type: "tool_result", ctx, name: "", callId, output: "ok" };
    return (done ? [call, result] : [call]) as never;
  };

  it("reads again when a set_progress result lands in the chat", async () => {
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    renderHook(() => useAeProgress(CONV), { wrapper });
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
    const land = (name: string, callId: string, done: boolean) =>
      act(() => useChatStore.setState({ blocks: toolBlocks(name, callId, done) }));
    // Another tool's result, and a call still running, change nothing.
    land("mcp__ae__get_progress", "call_0", true);
    land("mcp__ae__set_progress", "call_1", false);
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 150);
        }),
    );
    expect(fetched).toHaveBeenCalledTimes(1);
    land("mcp__ae__set_progress", "call_1", true);
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
  });

  it("reads again when the window comes back, though the app's default does not", async () => {
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 60_000 } },
    });
    renderHook(() => useAeProgress(CONV), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
    try {
      act(() => focusManager.setFocused(false));
      act(() => focusManager.setFocused(true));
      await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("keeps the timer after a good read", async () => {
    vi.useFakeTimers();
    try {
      // A finished chat polls once a minute.
      const idle = { ...AE_PROGRESS_SAMPLE, counts: { done: 7, running: 0, total: 7 } };
      fetched.mockImplementation(async () => Response.json(idle));
      renderHook(() => useAeProgress(CONV), { wrapper });
      await act(() => vi.advanceTimersByTimeAsync(125_000));
      expect(fetched).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([401, 403])("asks again 5 minutes after a %i and shows the view", async (status) => {
    vi.useFakeTimers();
    try {
      fetched.mockImplementation(async () => new Response("{}", { status }));
      const { result } = renderHook(() => useAeProgress(CONV), { wrapper });
      // Reading data here makes the hook render again when it changes.
      expect(result.current.data).toBeUndefined();
      await act(() => vi.advanceTimersByTimeAsync(299_000));
      expect(result.current.data).toBeNull();
      expect(fetched).toHaveBeenCalledTimes(1);
      fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(fetched).toHaveBeenCalledTimes(2);
      expect(result.current.data?.counts.total).toBe(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it("schedules no poll after a 404", async () => {
    vi.useFakeTimers();
    try {
      fetched.mockImplementation(async () => new Response("{}", { status: 404 }));
      renderHook(() => useAeProgress(CONV), { wrapper });
      await act(() => vi.advanceTimersByTimeAsync(3_600_000));
      expect(fetched).toHaveBeenCalledTimes(1);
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

describe("useAeProgress and the waiting list", () => {
  function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetched.mockImplementation(async () => Response.json(AE_PROGRESS_SAMPLE));
    client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [{ id: "card_a" }] });
    const hook = renderHook(() => useAeProgress(CONV), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    return { client, hook };
  }

  it("reads the view again when a queued card leaves the list", async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeTruthy());
    const reads = fetched.mock.calls.length;
    act(() => client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [] }));
    await waitFor(() => expect(fetched.mock.calls.length).toBeGreaterThan(reads));
  });

  it("does not read again when a card is only added or moves from open to queued", async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeTruthy());
    const reads = fetched.mock.calls.length;
    act(() =>
      client.setQueryData(AE_WAITING_QUERY_KEY, {
        items: [{ id: "card_b" }],
        queued: [{ id: "card_a" }],
      }),
    );
    act(() =>
      client.setQueryData(AE_WAITING_QUERY_KEY, {
        items: [],
        queued: [{ id: "card_a" }, { id: "card_b" }],
      }),
    );
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 150);
    });
    expect(fetched.mock.calls.length).toBe(reads);
  });

  it("ignores a degraded list: it neither reads nor moves the baseline", async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeTruthy());
    const reads = fetched.mock.calls.length;
    // A degraded list omits the queued card A while it is still open: no read.
    act(() =>
      client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [], degraded: ["queue"] }),
    );
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 150);
    });
    expect(fetched.mock.calls.length).toBe(reads);
    // The next healthy list lacks A: it settled, so the view is read, against the healthy baseline.
    act(() => client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [] }));
    await waitFor(() => expect(fetched.mock.calls.length).toBeGreaterThan(reads));
  });

  it("reads once for a departure however many subscribers are mounted", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetched.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 40);
      });
      return Response.json(AE_PROGRESS_SAMPLE);
    });
    client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [{ id: "card_a" }] });
    const wrap = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const hooks = [1, 2, 3].map(() => renderHook(() => useAeProgress(CONV), { wrapper: wrap }));
    await waitFor(() => expect(hooks[0]!.result.current.data).toBeTruthy());
    const reads = fetched.mock.calls.length;
    act(() => client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [] }));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(fetched.mock.calls.length).toBe(reads + 1);
  });

  it("cancels a read already in flight when the card leaves and runs a fresh one", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let release: (() => void) | null = null;
    let stale = false;
    fetched.mockImplementation(async () => {
      const old = stale;
      if (old) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return Response.json(
        old
          ? AE_PROGRESS_SAMPLE
          : { ...AE_PROGRESS_SAMPLE, counts: { ...AE_PROGRESS_SAMPLE.counts, total: 99 } },
      );
    });
    client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [{ id: "card_a" }] });
    const hook = renderHook(() => useAeProgress(CONV), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(hook.result.current.data).toBeTruthy());
    // A poll is out (it started before the server settled the card) when the card leaves: a
    // fresh read starts and the poll's late answer must not win.
    stale = true;
    void client.refetchQueries({ queryKey: aeProgressQueryKey(CONV) });
    await waitFor(() => expect(fetched.mock.calls.length).toBe(2));
    stale = false;
    act(() => client.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued: [] }));
    await waitFor(() => expect(fetched.mock.calls.length).toBe(3));
    // The old read finishing late must not win.
    act(() => release?.());
    await waitFor(() => expect(hook.result.current.data?.counts.total).toBe(99));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(hook.result.current.data?.counts.total).toBe(99);
  });
});
