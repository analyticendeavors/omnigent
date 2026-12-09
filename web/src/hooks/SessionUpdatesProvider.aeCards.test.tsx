import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation, ConversationsPage } from "@/hooks/useConversations";
import type * as IdentityModule from "@/lib/identity";
import type { ConversationsInfiniteData } from "@/lib/sessionListCache";

const subscribe = vi.fn((_fn: () => void) => () => {});
vi.mock("@/lib/sessionUpdatesSocket", () => ({
  sessionUpdatesSocket: {
    start: vi.fn(),
    stop: vi.fn(),
    setWatched: vi.fn(),
    subscribe: (fn: () => void) => subscribe(fn),
  },
}));

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  authenticatedFetch: fetchMock,
}));

import { AE_WAITING_QUERY_KEY, useAeOpenCardCounts, useAeOpenCards } from "@/lib/aeWaitingCards";
import { SessionUpdatesProvider } from "./SessionUpdatesProvider";

const card = {
  id: "card_1",
  kind: "decide",
  text: "Ship it?",
  choices: [],
  pictures: [],
  session_id: "conv_a",
  session_title: "A",
  asked_at: 1,
  url: "/c/conv_a",
};
const listOf = (items: unknown[]) => ({ items, counts: {}, total: items.length, degraded: [] });

function conv(id: string): Conversation {
  return {
    id,
    object: "conversation",
    title: null,
    created_at: 0,
    updated_at: 0,
    labels: {},
    permission_level: 100,
  };
}

function seed(client: QueryClient) {
  const page: ConversationsPage = {
    data: [conv("conv_a"), conv("conv_b")],
    first_id: "conv_a",
    last_id: "conv_b",
    has_more: false,
  };
  client.setQueryData(["conversations", "", false], {
    pages: [page],
    pageParams: [undefined],
  } satisfies ConversationsInfiniteData);
  client.setQueryData(AE_WAITING_QUERY_KEY, listOf([card]));
}

// The sidebar's poller plus one row's mark, as the app mounts them.
function Mark() {
  useAeOpenCardCounts({ poll: true });
  return <span data-testid="mark">{useAeOpenCards("conv_a")}</span>;
}

function frameHandler(): (frame: unknown) => void {
  const call = subscribe.mock.calls.at(-1);
  if (!call) throw new Error("provider never subscribed to the socket");
  return call[0] as unknown as (frame: unknown) => void;
}

const changed = (id: string, status = "running") => ({
  type: "changed",
  items: [{ ...conv(id), status }],
});
const waitingReads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes("/v1/ae/cards/waiting")).length;

beforeEach(() => {
  subscribe.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => listOf([]),
  }));
});

afterEach(() => cleanup());

describe("SessionUpdatesProvider and open question cards", () => {
  it("rereads the waiting list once when a marked chat changes, and the mark clears", async () => {
    const client = new QueryClient();
    seed(client);
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionUpdatesProvider>
            <Mark />
          </SessionUpdatesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("mark").textContent).toBe("1");
    const handler = frameHandler();
    // A chat with no card changing reads nothing.
    act(() => handler(changed("conv_b", "idle")));
    expect(waitingReads()).toBe(0);
    // A burst of updates for the marked chat reads the list once.
    act(() => {
      handler(changed("conv_a", "idle"));
      handler(changed("conv_a", "idle"));
      handler(changed("conv_a", "idle"));
    });
    await waitFor(() => expect(screen.getByTestId("mark").textContent).toBe("0"));
    // The burst's held changes are not read again once the first read cleared the chat.
    await act(async () => {
      await new Promise((r) => {
        setTimeout(r, 5_100);
      });
    });
    expect(waitingReads()).toBe(1);
  }, 10_000);

  it("reads a marked chat's changes at most once per 5 s while its card stays open", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(async () => ({
        ok: true,
        status: 200,
        json: async () => listOf([card]),
      }));
      const client = new QueryClient();
      seed(client);
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <SessionUpdatesProvider>
              <Mark />
            </SessionUpdatesProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const handler = frameHandler();
      for (let i = 0; i < 10; i += 1) {
        act(() => handler(changed("conv_a", "idle")));
        // eslint-disable-next-line no-await-in-loop -- each second of the stream runs in order
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
      }
      // 10 s of streaming: the first change, then one read per 5 s gap.
      expect(waitingReads()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips the read for a running chat's frame, but not for a frame with no status", async () => {
    const client = new QueryClient();
    seed(client);
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionUpdatesProvider>
            <Mark />
          </SessionUpdatesProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const handler = frameHandler();
    // A running chat's cards are hidden, so its stream reads nothing.
    act(() => handler(changed("conv_a")));
    expect(waitingReads()).toBe(0);
    // Frames carry partial rows: one without a status is still read.
    const { status: _status, ...partial } = changed("conv_a").items[0];
    act(() => handler({ type: "changed", items: [partial] }));
    await waitFor(() => expect(screen.getByTestId("mark").textContent).toBe("0"));
    expect(waitingReads()).toBe(1);
  });
});
