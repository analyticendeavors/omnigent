import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defineExtension,
  type Disposable,
  type ExtensionContext,
} from "../../../../sdks/web-extension/src/index";
import { ExtensionViewHost } from "../ExtensionViewHost";
import { EXTENSION_RPC_SOURCE, EXTENSION_RPC_VERSION } from "../rpc/protocol";
import type { ExtensionCatalogItem, ExtensionPage } from "../types";
import { useAeOpenTarget } from "./useAeOpenTarget";

vi.mock("../rpc/host", () => ({
  createExtensionNonce: () => "nonce",
  loadExtensionBundle: vi.fn(async () => ({})),
  buildExtensionDocument: () => ({ srcDoc: "<html></html>", identity }),
}));

const page: ExtensionPage = { id: "acme.main", title: "Main", route: "main", view: "main" };
const extension = { id: "acme", browser: {} } as ExtensionCatalogItem;
const identity = {
  extensionId: "acme",
  pageId: page.id,
  view: page.view,
  nonce: "nonce",
  apiVersion: EXTENSION_RPC_VERSION,
};
const THEME = { "theme.changed": { theme: "dark" } };
const refresh = async () => [extension];

class FakePort {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn();
  start = vi.fn();
  close = vi.fn();
}
let ports: FakePort[] = [];

function Page() {
  return (
    <ExtensionViewHost
      extension={extension}
      page={page}
      refresh={refresh}
      {...useAeOpenTarget(THEME)}
    />
  );
}

const opened = () =>
  ports[0].postMessage.mock.calls
    .map(([message]) => message as { type: string; event?: string; value?: unknown })
    .filter((message) => message.event === "navigation.open")
    .map((message) => message.value);

async function open(entries: string[]) {
  const router = createMemoryRouter([{ path: "*", element: <Page /> }], {
    initialEntries: entries,
  });
  render(<RouterProvider router={router} />);
  await screen.findByTitle("Main");
  await waitFor(() => expect(ports).toHaveLength(2));
  return router;
}

const ready = () =>
  act(async () =>
    ports[0].onmessage?.({
      data: { ...identity, source: EXTENSION_RPC_SOURCE, type: "ready" },
    } as MessageEvent<unknown>),
  );

beforeEach(() => {
  ports = [];
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = new FakePort();
      port2 = new FakePort();
      constructor() {
        ports = [this.port1, this.port2];
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("useAeOpenTarget", () => {
  it("sends the id once the page is ready, then takes it off the address with a replace", async () => {
    const router = await open(["/before", "/x?keep=1&open=guest%3Ahc-2027-02-05"]);
    expect(opened()).toEqual([]);
    expect(router.state.location.search).toContain("open=");

    await ready();
    expect(opened()).toEqual(["guest:hc-2027-02-05"]);
    expect(router.state.location.search).toBe("?keep=1");

    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/before");
    await act(() => router.navigate(1));
    expect(router.state.location.search).toBe("?keep=1");
    expect(opened()).toHaveLength(1);
  });

  it("sends each later id while the page stays open, the same one twice too", async () => {
    const router = await open(["/x"]);
    await ready();
    expect(opened()).toEqual([]);
    const follow = async (id: string) => {
      await act(() => router.navigate(`/x?open=${encodeURIComponent(id)}`));
      expect(router.state.location.search).toBe("");
    };
    await follow("social");
    await follow("social");
    await follow("videos:blog");
    expect(opened()).toEqual(["social", "social", "videos:blog"]);
  });

  it("keeps the other parameters of the later link", async () => {
    const router = await open(["/x?keep=old&open=needs"]);
    await ready();
    expect(router.state.location.search).toBe("?keep=old");
    await act(() => router.navigate("/x?keep=new&open=social"));
    expect(router.state.location.search).toBe("?keep=new");
    expect(opened()).toEqual(["needs", "social"]);
  });

  it.each([
    ["empty", ""],
    ["a slash", "git/repo"],
    ["markup", "<b>"],
    ["a space", "a b"],
    ["a trailing newline", "social\n"],
    ["201 characters", "a".repeat(201)],
  ])("drops %s and still cleans the address", async (_name, id) => {
    const router = await open([`/x?open=${encodeURIComponent(id)}`]);
    await ready();
    expect(opened()).toEqual([]);
    expect(router.state.location.search).toBe("");
  });

  it("keeps 200 characters", async () => {
    await open([`/x?open=${"a".repeat(200)}`]);
    await ready();
    expect(opened()).toEqual(["a".repeat(200)]);
  });
});

describe("the SDK's navigation.onOpen", () => {
  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    delete globalThis.__OMNIGENT_EXTENSION__;
  });

  it("hands the id of the event to the listener until it is disposed", async () => {
    globalThis.__OMNIGENT_EXTENSION__ = identity;
    const port = new FakePort();
    const seen: string[] = [];
    let subscription: Disposable | undefined;
    defineExtension({
      activate: (context: ExtensionContext) => {
        subscription = context.navigation.onOpen((id) => seen.push(id));
      },
    });
    const init = new Event("message");
    Object.defineProperties(init, {
      source: { value: window.parent },
      ports: { value: [port] },
      data: {
        value: { ...identity, source: EXTENSION_RPC_SOURCE, type: "init", capabilities: [] },
      },
    });
    window.dispatchEvent(init);
    const send = (value: string) =>
      port.onmessage?.({
        data: {
          ...identity,
          source: EXTENSION_RPC_SOURCE,
          type: "event",
          event: "navigation.open",
          value,
        },
      } as MessageEvent<unknown>);
    send("shorts:abc");
    subscription?.dispose();
    send("social");
    expect(seen).toEqual(["shorts:abc"]);
  });
});
