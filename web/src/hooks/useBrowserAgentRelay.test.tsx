import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// supportsBrowser gates the whole relay; force it true so the hook registers.
vi.mock("@/lib/nativeBridge", () => ({
  isElectronShell: () => true,
  supportsBrowser: () => true,
}));

// The relay POSTs claim + result through authenticatedFetch; mock it so we can
// script the claim response and inspect the result POST body.
const authenticatedFetch = vi.fn();
vi.mock("@/lib/identity", () => ({
  authenticatedFetch: (...args: unknown[]) => authenticatedFetch(...args),
}));
const getSessionSlim = vi.fn();
vi.mock("@/lib/sessionsApi", () => ({
  getSessionSlim: (...args: unknown[]) => getSessionSlim(...args),
}));
import { setSessionHost, setSessionParent } from "@/lib/sessionHost";
import { readArcaHostId, writeArcaHostId } from "@/lib/arcaHost";

import { emitBrowserActionRequest } from "@/lib/browserActionBus";
import type { BrowserActionRequestEvent } from "@/lib/events";
import { SNAPSHOT_JS, useBrowserAgentRelay } from "./useBrowserAgentRelay";
import { AE_DESKTOP_WALK_NOTE, AE_PRESS_KEY_UNSUPPORTED_ERROR } from "@/lib/aeBrowserTypedAction";
import { AE_AGENT_TAB_HIDDEN_HINT, aeResetBrowserHostActive } from "@/lib/aeBrowserRevealAgentTab";
import { writeSessionWorkspaceState } from "@/lib/sessionWorkspaceState";

const CONV = "conv_relay";

/** Mount the Browser pane marker BrowserPane renders for this chat; returns its remover. */
const mountPane = (id = CONV) => {
  const el = document.createElement("div");
  el.setAttribute("data-browser-pane-conversation", id);
  el.setAttribute("data-browser-pane-active", "true");
  el.getClientRects = () => [{ width: 10, height: 10 }] as unknown as DOMRectList;
  document.body.appendChild(el);
  return () => el.remove();
};
const renderRelay = (visibleId: string | null | undefined = CONV, client = new QueryClient()) => {
  return renderHook(({ id }) => useBrowserAgentRelay(id), {
    initialProps: { id: visibleId },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

/** Build a `browser.action_request` event for the bus. */
function actionEvent(
  action: string,
  args: Record<string, unknown> = {},
  actionId = "baction_1",
): BrowserActionRequestEvent {
  return { type: "browser_action_request", actionId, action, args };
}

/** A Response-like stub for authenticatedFetch. */
function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** Install a `window.omnigentDesktop` bridge; returns the mock so tests assert
 *  on the exact calls / scripted JS. */
function installBridge(overrides: Record<string, unknown> = {}) {
  const bridge = {
    browserOpenOrNavigate: vi.fn().mockResolvedValue({ ok: true, created: true }),
    browserScreenshot: vi
      .fn()
      .mockResolvedValue({ ok: true, dataUrl: "data:image/png;base64,AAA" }),
    browserExecute: vi.fn().mockResolvedValue({ ok: true, result: "ok" }),
    ...overrides,
  };
  (window as unknown as { omnigentDesktop?: unknown }).omnigentDesktop = bridge;
  return bridge;
}

/** Mount the relay and dispatch one action through the bus, then wait for the
 *  full claim → dispatch → result chain to settle. When the claim is expected
 *  to win, wait for the result POST; otherwise (drop paths) just wait for the
 *  single claim fetch to have fired. */
async function runAction(
  evt: BrowserActionRequestEvent,
  opts: { client?: QueryClient; expectResult?: boolean; source?: string } = {},
): Promise<void> {
  const { client = new QueryClient(), expectResult = true, source = CONV } = opts;
  renderRelay(CONV, client);
  emitBrowserActionRequest(evt, source);
  if (expectResult) {
    await vi.waitFor(
      () => {
        expect(
          authenticatedFetch.mock.calls.some((c) =>
            String(c[0]).includes("/browser/action_result/"),
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );
  } else {
    await vi.waitFor(() => expect(authenticatedFetch).toHaveBeenCalled());
    // Give the (dropped) handler a couple of turns to prove it does nothing more.
    await Promise.resolve();
    await Promise.resolve();
  }
}

/** The claim_token the winning-claim response carries in most tests. */
const WON = jsonResponse({ claimed: true, claim_token: "tok_1" });

/** Parse the JS string passed to browserExecute for the Nth call. */
function executedJs(bridge: { browserExecute: ReturnType<typeof vi.fn> }, n = 0): string {
  return bridge.browserExecute.mock.calls[n][1] as string;
}

/** Read the result body POSTed back for the last action_result call. */
function postedResult(): Record<string, unknown> {
  const call = authenticatedFetch.mock.calls.find((c) =>
    String(c[0]).includes("/browser/action_result/"),
  );
  if (!call) throw new Error("no action_result POST recorded");
  return JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>;
}

beforeEach(() => {
  aeResetBrowserHostActive();
  writeArcaHostId(null);
  authenticatedFetch.mockReset();
  getSessionSlim.mockReset().mockImplementation(async (id: string) => ({
    id,
    hostId: null,
    parentSessionId: null,
  }));
  for (const id of [CONV, "conv_visible_B", "conv_background_A", "parent", "middle", "root"]) {
    setSessionHost(id, null);
    setSessionParent(id, null);
  }
});

afterEach(() => {
  vi.clearAllMocks();
  (window as unknown as { omnigentDesktop?: unknown }).omnigentDesktop = undefined;
});

describe("useBrowserAgentRelay — claim-first protocol", () => {
  it("drops the action when the claim is lost (no dispatch, no result POST)", async () => {
    const bridge = installBridge();
    authenticatedFetch.mockResolvedValueOnce(jsonResponse({ claimed: false }));

    await runAction(actionEvent("navigate", { url: "https://example.com" }), {
      expectResult: false,
    });

    // Only the claim fetch fired; no dispatch, no result POST.
    expect(bridge.browserOpenOrNavigate).not.toHaveBeenCalled();
    expect(
      authenticatedFetch.mock.calls.some((c) => String(c[0]).includes("/browser/action_result/")),
    ).toBe(false);
  });

  it("drops the action when the claim call is not ok", async () => {
    const bridge = installBridge();
    authenticatedFetch.mockResolvedValueOnce(jsonResponse({}, false));

    await runAction(actionEvent("screenshot"), { expectResult: false });

    expect(bridge.browserScreenshot).not.toHaveBeenCalled();
  });

  it("drops the action when the claim fetch throws", async () => {
    const bridge = installBridge();
    authenticatedFetch.mockRejectedValueOnce(new Error("network"));

    await runAction(actionEvent("screenshot"), { expectResult: false });

    expect(bridge.browserScreenshot).not.toHaveBeenCalled();
  });

  it("on a won claim, dispatches and POSTs the result with the claim token", async () => {
    const bridge = installBridge();
    authenticatedFetch.mockResolvedValueOnce(WON).mockResolvedValueOnce(jsonResponse({}));

    await runAction(actionEvent("navigate", { url: "https://example.com" }));

    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      CONV,
      "https://example.com",
      undefined,
      {
        force: true,
        agent: true,
      },
    );
    const body = postedResult();
    expect(body.claim_token).toBe("tok_1");
    expect((body.result as { ok: boolean }).ok).toBe(true);
  });

  it("routes claim, dispatch, and result to the delivering conversation, not the mounted one", async () => {
    // A background conversation (A) issues a browser action while a different
    // conversation (B) is on screen and owns the relay. Every hop must target A:
    // claiming at B is rejected as an owner mismatch, so nothing executes and
    // A's browser tool times out. This is what background streams made reachable.
    const VISIBLE = "conv_visible_B";
    const BACKGROUND = "conv_background_A";
    const bridge = installBridge();
    authenticatedFetch.mockResolvedValueOnce(WON).mockResolvedValueOnce(jsonResponse({}));

    renderRelay(VISIBLE);
    emitBrowserActionRequest(actionEvent("navigate", { url: "https://a" }), BACKGROUND);

    await vi.waitFor(() => {
      expect(
        authenticatedFetch.mock.calls.some((c) => String(c[0]).includes("/browser/action_result/")),
      ).toBe(true);
    });

    const claimUrl = String(
      authenticatedFetch.mock.calls.find((c) =>
        String(c[0]).includes("/browser/action_claim/"),
      )![0],
    );
    expect(claimUrl).toContain(`/v1/sessions/${BACKGROUND}/browser/action_claim/`);
    expect(claimUrl).not.toContain(VISIBLE);

    // Dispatch targeted A's WebContentsView, and the result posted to A.
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(BACKGROUND, "https://a", undefined, {
      force: true,
      agent: true,
    });
    const resultUrl = String(
      authenticatedFetch.mock.calls.find((c) =>
        String(c[0]).includes("/browser/action_result/"),
      )![0],
    );
    expect(resultUrl).toContain(`/v1/sessions/${BACKGROUND}/browser/action_result/`);
  });

  it("completes the source session's screenshot when the visible session changes mid-claim", async () => {
    const bridge = installBridge();
    let resolveClaim!: (response: Response) => void;
    authenticatedFetch
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveClaim = resolve;
          }),
      )
      .mockResolvedValue(jsonResponse({}));
    const hook = renderRelay(CONV);
    emitBrowserActionRequest(actionEvent("screenshot"), "conv_background_A");
    await vi.waitFor(() => expect(authenticatedFetch).toHaveBeenCalledTimes(1));
    hook.rerender({ id: "conv_visible_B" });
    resolveClaim(WON);
    await vi.waitFor(() =>
      expect(postedResult().result).toEqual({
        ok: true,
        data_url: "data:image/png;base64,AAA",
      }),
    );
    expect(bridge.browserScreenshot).toHaveBeenCalledWith("conv_background_A", {
      deadlineAt: expect.any(Number),
    });
    expect(authenticatedFetch.mock.calls[0][0]).toContain(
      "/v1/sessions/conv_background_A/browser/action_claim/",
    );
    expect(authenticatedFetch.mock.calls[1][0]).toContain(
      "/v1/sessions/conv_background_A/browser/action_result/",
    );
  });

  it("cancels a pending claimed action when leaving all conversations", async () => {
    const bridge = installBridge();
    let resolveClaim!: (response: Response) => void;
    authenticatedFetch
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveClaim = resolve;
          }),
      )
      .mockResolvedValue(jsonResponse({}));
    const hook = renderRelay();
    emitBrowserActionRequest(actionEvent("screenshot"), "conv_background_A");
    await vi.waitFor(() => expect(authenticatedFetch).toHaveBeenCalledTimes(1));
    hook.rerender({ id: null });
    resolveClaim(WON);
    await vi.waitFor(() =>
      expect(postedResult().result).toEqual({
        ok: false,
        error: "browser relay context changed",
      }),
    );
    expect(bridge.browserScreenshot).not.toHaveBeenCalled();
    emitBrowserActionRequest(actionEvent("screenshot", {}, "later"), "conv_background_A");
    expect(authenticatedFetch).toHaveBeenCalledTimes(2);
  });
});

describe("useBrowserAgentRelay — action dispatch", () => {
  beforeEach(() => {
    // Every dispatch test wins the claim, then a benign result POST.
    authenticatedFetch.mockResolvedValue(WON);
  });
  it("derives inherited provenance from the source session, never model args or visible host", async () => {
    const bridge = installBridge();
    writeArcaHostId("arca-host");
    setSessionHost(CONV, "local-host");
    setSessionHost("parent", "arca-host");
    setSessionParent("conv_background_A", "parent");
    getSessionSlim.mockImplementation(async (id: string) => ({
      id,
      hostId: id === "parent" ? "arca-host" : null,
      parentSessionId: id === "parent" ? null : "parent",
    }));
    await runAction(
      actionEvent("navigate", {
        url: "http://localhost:5173",
        sourceHostId: "forged",
        isArca: true,
      }),
      { source: "conv_background_A" },
    );
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      {
        force: true,
        agent: true,
        sourceHostId: "arca-host",
        rememberedArcaHostId: "arca-host",
      },
    );
    expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual(["conv_background_A", "parent"]);
  });

  it("corrects a mismatched remembered Arca host after an authorized preview retry", async () => {
    const bridge = installBridge();
    const client = new QueryClient();
    client.setQueryData(
      ["hosts", { includeSandbox: false }],
      [
        {
          host_id: "actual-arca-host-b",
          name: "Jackson's arca",
          owner: "jackson",
          status: "online",
        },
      ],
    );
    writeArcaHostId("remembered-host-a");
    setSessionHost("conv_background_A", "actual-arca-host-b");
    getSessionSlim.mockResolvedValue({
      id: "conv_background_A",
      hostId: "actual-arca-host-b",
      parentSessionId: null,
    });

    await runAction(actionEvent("navigate", { url: "http://localhost:5173" }), {
      client,
      source: "conv_background_A",
    });

    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      {
        force: true,
        agent: true,
        sourceHostId: "actual-arca-host-b",
        rememberedArcaHostId: "remembered-host-a",
        sourceIsArcaHost: true,
      },
    );
    expect(readArcaHostId()).toBe("actual-arca-host-b");
  });

  it("loads a child's own host before granting eligibility from a parent-list hint", async () => {
    const bridge = installBridge();
    setSessionHost("parent", "arca-host");
    setSessionParent("conv_background_A", "parent");
    getSessionSlim.mockResolvedValue({
      id: "conv_background_A",
      hostId: "other-host",
      parentSessionId: "parent",
    });
    await runAction(actionEvent("navigate", { url: "http://localhost:5173" }), {
      source: "conv_background_A",
    });
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "other-host" },
    );
  });

  it("uses an authoritative cached child snapshot without refetching or trusting parent hints", async () => {
    const bridge = installBridge();
    const client = new QueryClient();
    client.setQueryData(["session", "conv_background_A"], {
      id: "conv_background_A",
      hostId: "other-host",
      parentSessionId: "parent",
    });
    setSessionHost("parent", "arca-host");
    setSessionParent("conv_background_A", "parent");
    renderRelay(CONV, client);
    emitBrowserActionRequest(
      actionEvent("navigate", { url: "http://localhost:5173" }),
      "conv_background_A",
    );
    await vi.waitFor(() => expect(postedResult().result).toHaveProperty("ok", true));
    expect(getSessionSlim).not.toHaveBeenCalled();
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "other-host" },
    );
  });

  it("reads an unloaded intermediate's own host instead of borrowing a distant Arca hint", async () => {
    const bridge = installBridge();
    setSessionParent(CONV, "middle");
    setSessionParent("middle", "root");
    setSessionHost("root", "arca-host");
    getSessionSlim.mockImplementation(async (id: string) => ({
      id,
      hostId: id === "middle" ? "other-host" : null,
      parentSessionId: id === CONV ? "middle" : "root",
    }));
    await runAction(actionEvent("navigate", { url: "http://localhost:5173" }));
    expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual([CONV, "middle"]);
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      CONV,
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "other-host" },
    );
  });

  it("inherits only through authoritative hostless hops and reuses cached ancestor snapshots", async () => {
    const bridge = installBridge();
    const client = new QueryClient();
    client.setQueryData(["session", "middle"], {
      id: "middle",
      hostId: null,
      parentSessionId: "root",
    });
    client.setQueryData(["session", "root"], {
      id: "root",
      hostId: "arca-host",
      parentSessionId: null,
    });
    const fetchQuery = vi.spyOn(client, "fetchQuery");
    setSessionParent(CONV, "middle");
    setSessionParent("middle", "root");
    setSessionHost("root", "arca-host");
    getSessionSlim.mockResolvedValue({ id: CONV, hostId: null, parentSessionId: "middle" });
    renderRelay(CONV, client);
    emitBrowserActionRequest(actionEvent("navigate", { url: "http://localhost:5173" }), CONV);
    await vi.waitFor(() => expect(postedResult().result).toHaveProperty("ok", true));
    expect(fetchQuery.mock.calls.map(([query]) => query.queryKey)).toEqual([
      ["session", CONV],
      ["session", "middle"],
      ["session", "root"],
    ]);
    expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual([CONV]);
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      CONV,
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "arca-host" },
    );
  });

  it.each(["lookup failure", "cycle"])(
    "does not borrow a distant host hint when authoritative ancestry ends in %s",
    async (failure) => {
      const bridge = installBridge();
      const client = new QueryClient();
      client.setQueryData(["session", "root"], {
        id: "root",
        hostId: "arca-host",
        parentSessionId: null,
      });
      setSessionParent(CONV, "middle");
      setSessionParent("middle", "root");
      setSessionHost("root", "arca-host");
      getSessionSlim.mockImplementation(async (id: string) => {
        if (id === "middle" && failure === "lookup failure") {
          throw new Error("ancestor unavailable");
        }
        return { id, hostId: null, parentSessionId: id === CONV ? "middle" : CONV };
      });
      renderRelay(CONV, client);
      emitBrowserActionRequest(actionEvent("navigate", { url: "http://localhost:5173" }), CONV);
      await vi.waitFor(() => expect(postedResult().result).toHaveProperty("ok", true));
      expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual([CONV, "middle"]);
      expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
        CONV,
        "http://localhost:5173",
        undefined,
        { force: true, agent: true },
      );
    },
  );

  it.each(["http://localhost:5173", "https://example.com"])(
    "does not authorize an inherited hint after the source lookup fails (%s)",
    async (url) => {
      const bridge = installBridge();
      setSessionHost("parent", "arca-host");
      setSessionParent("conv_background_A", "parent");
      getSessionSlim.mockRejectedValue(new Error("source unavailable"));
      await runAction(actionEvent("navigate", { url }), { source: "conv_background_A" });
      expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
        "conv_background_A",
        url,
        undefined,
        { force: true, agent: true },
      );
      expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual(["conv_background_A"]);
    },
  );

  it("fetches missing source metadata and leaves failed/unknown resolution unprivileged", async () => {
    const bridge = installBridge();
    getSessionSlim.mockRejectedValue(new Error("unknown session"));
    await runAction(actionEvent("navigate", { url: "http://localhost:5173", isArca: true }));
    expect(getSessionSlim).toHaveBeenCalledWith(CONV);
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      CONV,
      "http://localhost:5173",
      undefined,
      { force: true, agent: true },
    );
  });

  it("keeps source-host resolution alive across visible-session switches", async () => {
    const bridge = installBridge();
    let resolveHost!: (source: unknown) => void;
    getSessionSlim.mockImplementation((id: string) =>
      id === "parent"
        ? new Promise((resolve) => {
            resolveHost = resolve;
          })
        : Promise.resolve({ id, hostId: null, parentSessionId: "parent" }),
    );
    const hook = renderRelay();
    emitBrowserActionRequest(
      actionEvent("navigate", { url: "http://localhost:5173" }),
      "conv_background_A",
    );
    await vi.waitFor(() => expect(getSessionSlim).toHaveBeenCalledWith("parent"));
    hook.rerender({ id: "conv_visible_B" });
    setSessionHost("conv_visible_B", "local-host");
    resolveHost({ id: "parent", hostId: "arca-host", parentSessionId: null });
    await vi.waitFor(() =>
      expect(postedResult().result).toEqual({
        ok: true,
        data: { final_url: "http://localhost:5173" },
      }),
    );
    expect(getSessionSlim.mock.calls.map(([id]) => id)).toEqual(["conv_background_A", "parent"]);
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "arca-host" },
    );
    expect(authenticatedFetch.mock.calls[1][0]).toContain(
      "/v1/sessions/conv_background_A/browser/action_result/",
    );
  });

  it("does not dispatch a stale metadata resolution after relay unmount", async () => {
    const bridge = installBridge();
    let resolve!: (source: unknown) => void;
    getSessionSlim.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const hook = renderRelay();
    emitBrowserActionRequest(actionEvent("navigate", { url: "http://localhost:5173" }), CONV);
    await vi.waitFor(() => expect(getSessionSlim).toHaveBeenCalledWith(CONV));
    hook.unmount();
    resolve({ id: CONV, hostId: "arca-host", parentSessionId: null });
    await vi.waitFor(() =>
      expect(postedResult().result).toEqual({
        ok: false,
        error: "browser relay context changed",
      }),
    );
    expect(bridge.browserOpenOrNavigate).not.toHaveBeenCalled();
  });

  it("keeps the authoritative source lookup alive across visible-session switches", async () => {
    const bridge = installBridge();
    let resolve!: (source: unknown) => void;
    getSessionSlim.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const hook = renderRelay();
    emitBrowserActionRequest(
      actionEvent("navigate", { url: "http://localhost:5173" }),
      "conv_background_A",
    );
    await vi.waitFor(() => expect(getSessionSlim).toHaveBeenCalledWith("conv_background_A"));
    hook.rerender({ id: "conv_visible_B" });
    setSessionHost("conv_visible_B", "local-host");
    resolve({ id: "conv_background_A", hostId: "arca-host", parentSessionId: null });
    await vi.waitFor(() => expect(postedResult().result).toHaveProperty("ok", true));
    expect(bridge.browserOpenOrNavigate).toHaveBeenCalledWith(
      "conv_background_A",
      "http://localhost:5173",
      undefined,
      { force: true, agent: true, sourceHostId: "arca-host" },
    );
  });

  it("navigate: reports the final_url and marks it agent+force", async () => {
    installBridge();
    await runAction(actionEvent("navigate", { url: "https://myhost/page" }));
    expect((postedResult().result as { data: { final_url: string } }).data.final_url).toBe(
      "https://myhost/page",
    );
  });

  it("navigate: empty url is rejected before touching the bridge", async () => {
    const bridge = installBridge();
    await runAction(actionEvent("navigate", { url: "" }));
    expect(bridge.browserOpenOrNavigate).not.toHaveBeenCalled();
    expect((postedResult().result as { ok: boolean; error: string }).error).toMatch(
      /url is required/,
    );
  });

  it("navigate: surfaces the bridge error when the registry rejects", async () => {
    installBridge({
      browserOpenOrNavigate: vi.fn().mockResolvedValue({ ok: false, error: "blocked host" }),
    });
    await runAction(actionEvent("navigate", { url: "https://x" }));
    expect((postedResult().result as { error: string }).error).toBe("blocked host");
  });

  it("screenshot: returns the data_url from the bridge", async () => {
    installBridge();
    await runAction(actionEvent("screenshot"));
    expect((postedResult().result as { data_url: string }).data_url).toBe(
      "data:image/png;base64,AAA",
    );
  });

  it("screenshot: reports 'No browser open' when the bridge has no image", async () => {
    installBridge({ browserScreenshot: vi.fn().mockResolvedValue({ ok: true }) });
    await runAction(actionEvent("screenshot"));
    expect((postedResult().result as { error: string }).error).toMatch(/No browser open/);
  });

  it("snapshot: parses the executed JSON tree", async () => {
    const bridge = installBridge({
      browserExecute: vi
        .fn()
        .mockResolvedValue({ ok: true, result: JSON.stringify({ snapshot_id: "s1", tree: "x" }) }),
    });
    await runAction(actionEvent("snapshot"));
    // The snapshot JS is the fixed SNAPSHOT_JS constant (walks the DOM).
    expect(executedJs(bridge)).toContain("__omni_refs__");
    expect((postedResult().result as { data: { snapshot_id: string } }).data.snapshot_id).toBe(
      "s1",
    );
  });

  it("snapshot: reports a parse error on non-JSON output", async () => {
    installBridge({ browserExecute: vi.fn().mockResolvedValue({ ok: true, result: "not json" }) });
    await runAction(actionEvent("snapshot"));
    expect((postedResult().result as { error: string }).error).toMatch(/snapshot parse failed/);
  });

  it("click by ref: validates snapshot_id and clicks the resolved element", async () => {
    const bridge = installBridge();
    await runAction(actionEvent("click", { ref: 7, snapshot_id: "snap-9" }));
    const js = executedJs(bridge);
    expect(js).toContain('__omni_snapshot_id__ !== "snap-9"');
    expect(js).toContain("__omni_refs__");
    expect(js).toContain("el.click()");
    expect((postedResult().result as { ok: boolean }).ok).toBe(true);
  });

  it("click by selector: resolves via querySelector (neutral selector, JSON-escaped)", async () => {
    const bridge = installBridge();
    await runAction(actionEvent("click", { selector: "button.submit" }));
    const js = executedJs(bridge);
    expect(js).toContain('document.querySelector("button.submit")');
  });

  it("type: sets the value via the native setter and dispatches input/change", async () => {
    const bridge = installBridge();
    await runAction(actionEvent("type", { ref: 3, text: "hello" }));
    const js = executedJs(bridge);
    expect(js).toContain('"hello"'); // text JSON-escaped into the payload
    expect(js).toContain("input");
    expect(js).toContain("change");
    expect((postedResult().result as { ok: boolean }).ok).toBe(true);
  });

  it("click: surfaces the in-page execute error", async () => {
    installBridge({
      browserExecute: vi.fn().mockResolvedValue({ ok: false, error: "selector not found: x" }),
    });
    await runAction(actionEvent("click", { selector: "x" }));
    expect((postedResult().result as { error: string }).error).toBe("selector not found: x");
  });

  it("unknown action is reported, not dispatched", async () => {
    installBridge();
    await runAction(actionEvent("teleport"));
    expect((postedResult().result as { error: string }).error).toMatch(
      /Unknown browser action: teleport/,
    );
  });

  it("missing bridge method → 'does not support the browser pane'", async () => {
    installBridge({ browserExecute: undefined });
    await runAction(actionEvent("snapshot"));
    expect((postedResult().result as { error: string }).error).toMatch(
      /does not support the browser pane/,
    );
  });

  it("type: missing execute bridge → 'does not support the browser pane'", async () => {
    installBridge({ browserExecute: undefined });
    await runAction(actionEvent("type", { ref: 1, text: "x" }));
    expect((postedResult().result as { error: string }).error).toMatch(
      /does not support the browser pane/,
    );
  });

  it("navigate: missing open bridge → 'does not support the browser pane'", async () => {
    installBridge({ browserOpenOrNavigate: undefined });
    await runAction(actionEvent("navigate", { url: "https://x" }));
    expect((postedResult().result as { error: string }).error).toMatch(
      /does not support the browser pane/,
    );
  });

  it("dispatch surfaces a thrown in-page/IPC error as {ok:false} (outer catch)", async () => {
    installBridge({
      browserExecute: vi.fn().mockRejectedValue(new Error("execute blew up")),
    });
    await runAction(actionEvent("click", { selector: "x" }));
    expect((postedResult().result as { ok: boolean; error: string }).error).toBe("execute blew up");
  });

  it("AE: snapshot uses the typed bridge when the shell has one, never browserExecute", async () => {
    const browserPerformAction = vi
      .fn()
      .mockResolvedValue({ ok: true, result: JSON.stringify({ snapshot_id: "t1", tree: "x" }) });
    const bridge = installBridge({ browserPerformAction });
    await runAction(actionEvent("snapshot", { stray: 1 }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "snapshot", {});
    expect(bridge.browserExecute).not.toHaveBeenCalled();
    expect((postedResult().result as { data: { snapshot_id: string } }).data.snapshot_id).toBe(
      "t1",
    );
  });

  it("AE: click and type send only the keys the shell accepts, without nulls", async () => {
    const browserPerformAction = vi.fn().mockResolvedValue({ ok: true, result: "ok" });
    installBridge({ browserPerformAction, browserExecute: undefined });
    await runAction(actionEvent("type", { ref: 3, snapshot_id: "s", selector: null, text: "hi" }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "type", {
      ref: 3,
      snapshot_id: "s",
      text: "hi",
    });
    expect((postedResult().result as { ok: boolean }).ok).toBe(true);
  });

  it("AE: click surfaces the typed bridge's error", async () => {
    installBridge({
      browserPerformAction: vi
        .fn()
        .mockResolvedValue({ ok: false, error: "ref 9 not in snapshot" }),
    });
    await runAction(actionEvent("click", { ref: 9, text: "dropped" }));
    expect((postedResult().result as { error: string }).error).toBe("ref 9 not in snapshot");
  });

  it("AE: press_key sends only the key and its target through the typed bridge", async () => {
    const browserPerformAction = vi.fn().mockResolvedValue({ ok: true, result: "ok" });
    const bridge = installBridge({ browserPerformAction });
    await runAction(actionEvent("press_key", { key: "Enter", selector: "#ok", ref: null, x: 1 }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "press_key", {
      key: "Enter",
      selector: "#ok",
    });
    expect(bridge.browserExecute).not.toHaveBeenCalled();
    expect((postedResult().result as { ok: boolean }).ok).toBe(true);
  });

  it.each([
    ["has no typed bridge", undefined],
    ["answers null", vi.fn().mockResolvedValue(null)],
    [
      "does not know the action",
      vi.fn().mockResolvedValue({ ok: false, error: "Unsupported browser action" }),
    ],
  ])("AE: press_key on a shell that %s asks for an update", async (_name, perform) => {
    const bridge = installBridge(perform ? { browserPerformAction: perform } : {});
    await runAction(actionEvent("press_key", { key: "Tab" }));
    expect(bridge.browserExecute).not.toHaveBeenCalled();
    expect(postedResult().result).toEqual({ ok: false, error: AE_PRESS_KEY_UNSUPPORTED_ERROR });
  });

  it("AE: press_key keeps the shell's own refusal", async () => {
    const error = "Control+v would paste the user's clipboard; type text with browser_type";
    installBridge({ browserPerformAction: vi.fn().mockResolvedValue({ ok: false, error }) });
    await runAction(actionEvent("press_key", { key: "Control+v" }));
    expect(postedResult().result).toEqual({ ok: false, error });
  });

  it("AE: screenshot reports a blank capture as an error that names the Browser pane", async () => {
    const unmountPane = mountPane();
    installBridge({
      browserScreenshot: vi.fn().mockResolvedValue({ ok: true, dataUrl: "data:image/png;base64," }),
    });
    await runAction(actionEvent("screenshot"));
    const result = postedResult().result as { ok: boolean; error: string; data_url?: string };
    expect(result.ok).toBe(false);
    expect(result.data_url).toBeUndefined();
    expect(result.error).toMatch(/Browser pane/);
    expect(result.error).toMatch(/\[diag attempts=3 /);
    unmountPane();
  });

  it("AE: screenshot with no pane for this chat fails fast with a pane= diag", async () => {
    const shot = vi.fn().mockResolvedValue({ ok: true, dataUrl: "data:image/png;base64," });
    installBridge({ browserScreenshot: shot });
    await runAction(actionEvent("screenshot"));
    const result = postedResult().result as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(shot).toHaveBeenCalledTimes(1);
    expect(result.error).toMatch(/not shown in any Browser pane/);
    expect(result.error).toMatch(/pane=none set=skipped mounted=same\]/);
  });

  it("AE: the relay sees an attach event fired before its first action", async () => {
    let fire: ((p: { conversationId: string | null }) => void) | undefined;
    const setActive = vi.fn().mockResolvedValue({ ok: true });
    installBridge({
      browserScreenshot: vi.fn().mockResolvedValue({ ok: true, dataUrl: "data:image/png;base64," }),
      onBrowserHostActiveChanged: vi.fn((cb) => {
        fire = cb;
        return () => {};
      }),
      browserSetActive: setActive,
    });
    const unmountPane = mountPane();
    renderRelay(CONV, new QueryClient());
    fire?.({ conversationId: CONV });
    emitBrowserActionRequest(actionEvent("screenshot"), CONV);
    await vi.waitFor(
      () => {
        expect(
          authenticatedFetch.mock.calls.some((c) =>
            String(c[0]).includes("/browser/action_result/"),
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );
    expect(setActive.mock.calls).toEqual([[CONV], [null], [CONV]]);
    unmountPane();
    expect((postedResult().result as { error: string }).error).toContain("attached=same");
  });

  it("AE: screenshot selects the agent tab first when the pane shows another tab", async () => {
    writeSessionWorkspaceState(CONV, {
      openBrowsers: ["agent-browser", "t2"],
      selectedBrowserId: "t2",
    });
    const bridge = installBridge();
    await runAction(actionEvent("screenshot"));
    expect(bridge.browserScreenshot).toHaveBeenCalledWith(CONV, {
      deadlineAt: expect.any(Number),
    });
    expect(postedResult().result).toEqual({ ok: true, data_url: "data:image/png;base64,AAA" });
    writeSessionWorkspaceState(CONV, { openBrowsers: [], selectedBrowserId: null });
  });

  it("AE: a rejected capture names the hidden agent tab", async () => {
    writeSessionWorkspaceState(CONV, {
      openBrowsers: ["agent-browser", "t2"],
      selectedBrowserId: "t2",
    });
    installBridge({ browserScreenshot: vi.fn().mockRejectedValue(new Error("UnknownVizError")) });
    await runAction(actionEvent("screenshot"));
    const result = postedResult().result as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("UnknownVizError");
    expect(result.error).toContain(AE_AGENT_TAB_HIDDEN_HINT);
    writeSessionWorkspaceState(CONV, { openBrowsers: [], selectedBrowserId: null });
  });

  // The real v0.21.0 shell returns `result` as the snapshot script's JSON string
  // (browserIpc.js stringifies anything that is not already a string).
  const DESKTOP_021_SNAPSHOT = JSON.stringify({
    snapshot_id: "snap-example-021",
    url: "https://example.com/",
    title: "Example Domain",
    tree: '- heading "Example Domain" [ref=1]\n- link "More information..." [ref=2]',
  });

  it("AE: a 0.21 desktop (typed bridge) gets the typed snapshot plus the walk note", async () => {
    const browserPerformAction = vi
      .fn()
      .mockResolvedValue({ ok: true, result: DESKTOP_021_SNAPSHOT });
    const bridge = installBridge({ browserPerformAction });
    await runAction(actionEvent("snapshot"));
    expect(bridge.browserExecute).not.toHaveBeenCalled();
    const data = (postedResult().result as { data: Record<string, unknown> }).data;
    expect(data).toEqual({ ...JSON.parse(DESKTOP_021_SNAPSHOT), walk_note: AE_DESKTOP_WALK_NOTE });
  });

  it("AE: a 0.18 desktop (no typed bridge) runs the AE SNAPSHOT_JS with no walk note", async () => {
    const bridge = installBridge({
      browserExecute: vi.fn().mockResolvedValue({ ok: true, result: DESKTOP_021_SNAPSHOT }),
    });
    await runAction(actionEvent("snapshot"));
    expect(bridge.browserExecute).toHaveBeenCalledWith(CONV, SNAPSHOT_JS);
    const data = (postedResult().result as { data: Record<string, unknown> }).data;
    expect(data).toEqual(JSON.parse(DESKTOP_021_SNAPSHOT));
  });

  it("AE: click falls back to browserExecute when the typed bridge is absent", async () => {
    const bridge = installBridge();
    await runAction(actionEvent("click", { ref: 4, snapshot_id: "s4" }));
    expect(executedJs(bridge)).toContain("el.click()");
    expect((postedResult().result as { ok: boolean }).ok).toBe(true);
  });

  it("AE: a throwing typed bridge surfaces as {ok:false}", async () => {
    const bridge = installBridge({
      browserPerformAction: vi.fn().mockRejectedValue(new Error("view destroyed")),
    });
    await runAction(actionEvent("snapshot"));
    expect(bridge.browserExecute).not.toHaveBeenCalled();
    expect((postedResult().result as { ok: boolean; error: string }).error).toBe("view destroyed");
  });

  it("AE: ref plus selector sends the ref and its snapshot_id only", async () => {
    const browserPerformAction = vi.fn().mockResolvedValue({ ok: true, result: "ok" });
    installBridge({ browserPerformAction });
    await runAction(actionEvent("click", { ref: 2, snapshot_id: "s2", selector: "a.x" }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "click", { ref: 2, snapshot_id: "s2" });
  });

  it("AE: a string ref falls back to the selector, as the legacy path does", async () => {
    const browserPerformAction = vi.fn().mockResolvedValue({ ok: true, result: "ok" });
    installBridge({ browserPerformAction });
    await runAction(actionEvent("click", { ref: "2", snapshot_id: "s2", selector: "a.x" }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "click", { selector: "a.x" });
  });

  it("AE: type with no text sends an empty string", async () => {
    const browserPerformAction = vi.fn().mockResolvedValue({ ok: true, result: "ok" });
    installBridge({ browserPerformAction });
    await runAction(actionEvent("type", { ref: 1 }));
    expect(browserPerformAction).toHaveBeenCalledWith(CONV, "type", { ref: 1, text: "" });
  });
});

describe("useBrowserAgentRelay — result POST resilience", () => {
  it("swallows a failing result POST (best-effort; server timeout covers it)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installBridge();
    // Claim wins, but the result POST rejects — must not throw out of the handler.
    authenticatedFetch
      .mockResolvedValueOnce(WON)
      .mockRejectedValueOnce(new Error("result POST network error"));

    renderRelay();
    emitBrowserActionRequest(actionEvent("screenshot"), CONV);

    await vi.waitFor(() => {
      // Both the claim and the (failed) result POST were attempted.
      expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    });
    // The postResult catch logged rather than throwing.
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  it("does nothing when the shell exposes no bridge at handler time", async () => {
    // isElectronShell() is mocked true (hook registers), but omnigentDesktop is
    // absent — getBrowserDesktop() returns null, so the handler bails before claim.
    (window as unknown as { omnigentDesktop?: unknown }).omnigentDesktop = undefined;

    renderRelay();
    emitBrowserActionRequest(actionEvent("screenshot"), CONV);
    await Promise.resolve();
    await Promise.resolve();

    expect(authenticatedFetch).not.toHaveBeenCalled();
  });
});
