import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import {
  AE_WAITING_LIST_POLL_MS,
  AE_WAITING_POLL_MS,
  fetchAeWaiting,
  useAeOpenCardCounts,
  useAeOpenCards,
} from "./aeWaitingCards";

const list = {
  items: [
    {
      id: "card_1",
      kind: "decide",
      text: "Ship it?",
      choices: [],
      pictures: [],
      session_id: "s1",
      session_title: "One",
      asked_at: 1,
      url: "/c/s1",
    },
  ],
  counts: {},
  total: 1,
  degraded: [],
};

function Poller() {
  const counts = useAeOpenCardCounts({ poll: true });
  return <span data-testid="poller">{counts.get("s1") ?? 0}</span>;
}

function Row({ id }: { id: string }) {
  return <span data-testid={`row-${id}`}>{useAeOpenCards(id)}</span>;
}

function Folder() {
  return <span>{useAeOpenCardCounts().size}</span>;
}

let addRow: (() => void) | null = null;

function Harness() {
  const [rows, setRows] = useState<string[]>([]);
  addRow = () => setRows((r) => [...r, `s${r.length + 1}`]);
  return (
    <>
      <Poller />
      <Folder />
      {rows.map((id) => (
        <Row key={id} id={id} />
      ))}
    </>
  );
}

function wrap(client: QueryClient, children: ReactNode) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => list }));
  focusManager.setFocused(true);
});

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe("the waiting list has one poller", () => {
  it("reads the list once per cadence, however many rows mount and whenever they mount", async () => {
    const client = new QueryClient();
    render(wrap(client, <Harness />));
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Rows mount one by one after the list has gone stale: none reads it again.
    for (let i = 0; i < 4; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- rows mount one after another
      await tick(12_000);
      act(() => addRow?.());
      // eslint-disable-next-line no-await-in-loop -- rows mount one after another
      await tick(0);
    }
    // 48 s in: only the one poller's timer read it, every 5 s since round 4 (W3); rows add none.
    const reads = 1 + Math.floor(48_000 / AE_WAITING_LIST_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(reads);
    await tick(AE_WAITING_LIST_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(reads + 1);
  });

  it("reads nothing while the tab is hidden, rows mounting included", async () => {
    const client = new QueryClient();
    render(wrap(client, <Harness />));
    await tick(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    focusManager.setFocused(false);
    await tick(AE_WAITING_POLL_MS * 3);
    act(() => addRow?.());
    await tick(AE_WAITING_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// Review round 1, G6: the list's last tag is module state; it carried from one test into the next
// as If-None-Match. Each test now starts with none, as a fresh page does.
describe("G6: each test starts with no tag of the list", () => {
  it("a read that brings a tag keeps it for the next read", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ ETag: '"v1"' }),
      json: async () => list,
    }));
    await fetchAeWaiting();
    await fetchAeWaiting();
    expect(fetchMock.mock.calls[1]![1].headers).toEqual({ "If-None-Match": '"v1"' });
  });

  it("the next test's first read sends no tag", async () => {
    await fetchAeWaiting();
    expect(fetchMock.mock.calls[0]![1].headers).toEqual({});
  });
});
