// A conversation open must not show "Couldn't load <id>: CancelledError" when
// a cache operation cancels the shared ["session", id] fetch mid-flight.
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initChatStore, useChatStore } from "./chatStore";
import { conversationRegistry } from "./conversationRegistry";
import { resetStreamSlotManager, setStreamSlotManagerForTest } from "./streamSlots";

const ID = "conv_cancelled_load";

const openStreams = new Set<ReadableStreamDefaultController<Uint8Array>>();

function response(body: unknown, init: { status?: number; stream?: boolean } = {}): Response {
  const status = init.status ?? 200;
  let bodyStream: ReadableStream<Uint8Array> | null = null;
  if (init.stream) {
    bodyStream = new ReadableStream({ start: (c) => void openStreams.add(c) });
  }
  return {
    ok: status < 400,
    status,
    statusText: status < 400 ? "OK" : "Error",
    headers: new Headers({
      "content-type": init.stream ? "text/event-stream" : "application/json",
    }),
    json: async () => body,
    text: async () => JSON.stringify(body),
    body: bodyStream,
  } as unknown as Response;
}

const snapshot = {
  id: ID,
  agent_id: "agent_xyz",
  status: "idle",
  created_at: 0,
  items: [],
  labels: {},
};

let client: QueryClient;
let snapshotGets: number;
let snapshotHandler: () => Promise<Response>;

function routeFetch(input: RequestInfo | URL): Promise<Response> {
  const url = typeof input === "string" ? input : input.toString();
  const path = url.split("?")[0]!;
  if (path === `/v1/sessions/${ID}/stream`)
    return Promise.resolve(response(null, { stream: true }));
  if (path === `/v1/sessions/${ID}/items`) {
    return Promise.resolve(
      response({ object: "list", data: [], first_id: null, last_id: null, has_more: false }),
    );
  }
  if (path === `/v1/sessions/${ID}`) {
    snapshotGets += 1;
    return snapshotHandler();
  }
  return Promise.resolve(response({}));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  initChatStore(client);
  useChatStore.setState({ conversationId: null, conversationLoadError: null });
  setStreamSlotManagerForTest({
    tryAcquire: () => Promise.resolve({ release: () => Promise.resolve() }),
  });
  snapshotGets = 0;
  snapshotHandler = () => Promise.resolve(response(snapshot));
  vi.stubGlobal("fetch", vi.fn(routeFetch));
});

afterEach(() => {
  conversationRegistry.clear();
  for (const c of openStreams) {
    try {
      c.close();
    } catch {
      // Already closed.
    }
  }
  openStreams.clear();
  resetStreamSlotManager();
  vi.unstubAllGlobals();
});

/** Hold the first snapshot GET open until the returned release is called. */
function holdFirstSnapshot(): () => void {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  snapshotHandler = async () => {
    if (snapshotGets === 1) await held;
    return response(snapshot);
  };
  return release;
}

async function waitForSnapshotGet(count: number): Promise<void> {
  await vi.waitFor(() => expect(snapshotGets).toBeGreaterThanOrEqual(count));
}

describe("bind snapshot cancelled by a cache operation", () => {
  it("keeps loading when the session query is removed mid-fetch", async () => {
    const release = holdFirstSnapshot();
    const opening = useChatStore.getState().switchTo(ID);
    await waitForSnapshotGet(1);

    client.removeQueries({ queryKey: ["session", ID] });
    release();
    await opening;

    const state = conversationRegistry.peek(ID)!.getState();
    await vi.waitFor(() => expect(state.loadingConversation).toBe(false));
    expect(
      conversationRegistry.peek(ID)!.getState().conversationLoadError?.message ?? null,
    ).toBeNull();
    expect(snapshotGets).toBe(2);
    expect(client.getQueryData(["session", ID])).toMatchObject({ id: ID });
  });

  it("keeps loading when an invalidation cancels the fetch the bind shares", async () => {
    // An active observer with cached data owns the in-flight fetch; the bind's
    // fetchQuery dedupes onto it and a default invalidation cancels it.
    client.setQueryData(["session", ID], { id: ID });
    const observer = new QueryObserver(client, {
      queryKey: ["session", ID],
      queryFn: async () => (await fetch(`/v1/sessions/${ID}`)).json(),
      staleTime: 0,
    });
    const release = holdFirstSnapshot();
    const unsubscribe = observer.subscribe(() => {});
    await waitForSnapshotGet(1);
    const fetchQuery = vi.spyOn(client, "fetchQuery");
    const sessionFetches = (): number =>
      fetchQuery.mock.calls.filter(([o]) => o.queryKey[0] === "session" && o.queryKey[1] === ID)
        .length;

    const opening = useChatStore.getState().switchTo(ID);
    // The bind's fetchQuery has joined the observer's held GET.
    await vi.waitFor(() => expect(sessionFetches()).toBe(1));
    expect(snapshotGets).toBe(1);
    void client.invalidateQueries({ queryKey: ["session", ID] });
    release();
    await opening;

    await vi.waitFor(() =>
      expect(conversationRegistry.peek(ID)!.getState().loadingConversation).toBe(false),
    );
    expect(conversationRegistry.peek(ID)!.getState().conversationLoadError).toBeNull();
    // The retry joined the invalidation's refetch: a second fetchQuery, no third GET.
    expect(sessionFetches()).toBe(2);
    expect(snapshotGets).toBe(2);
    unsubscribe();
  });

  it("still shows the error when the server answers 404", async () => {
    snapshotHandler = () => Promise.resolve(response({ detail: "not found" }, { status: 404 }));
    await useChatStore.getState().switchTo(ID);

    await vi.waitFor(() =>
      expect(conversationRegistry.peek(ID)!.getState().conversationLoadError).not.toBeNull(),
    );
    expect(conversationRegistry.peek(ID)!.getState().conversationLoadError?.name).not.toBe(
      "CancelledError",
    );
  });
});
