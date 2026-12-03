// Tests for the master chat's slim panel: the mode switch posts only the owner's click, Away
// asks for an end time first and is off where the server refuses it, and the cost line is a
// running total for this chat only.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), sources: [] as string[] }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));
vi.mock("@/lib/aeMasterLive", () => ({
  aeLiveClock: (v: string) => v,
  useAeLiveCard: () => ({
    data: {
      deploy: { held: true, until: "17:32", running: null, merged: [{}, {}], mergedMore: 1 },
      sources: mocks.sources,
    },
    error: null,
  }),
}));

import { AeRailMaster, runningTokens } from "./AeRailMaster";

const SESSION = "m".repeat(32);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function modeBody(extra: Record<string, unknown> = {}) {
  return {
    mode: "ask",
    away_until: null,
    merges: 0,
    merge_cap: 5,
    away_available: true,
    wakes_today: 2,
    ...extra,
  };
}

let current = modeBody();

function route(url: string, init?: RequestInit): Response {
  if (url === "/v1/ae/master-chat/mode" && init?.method === "POST") {
    const sent = JSON.parse(String(init.body)) as { mode: string; away_until?: number };
    current = modeBody({ mode: sent.mode, away_until: sent.away_until ?? null });
    return json(200, current);
  }
  if (url === "/v1/ae/master-chat/mode") return json(200, current);
  if (url.startsWith("/v1/scheduled-tasks") || url.includes("scheduled")) return json(200, []);
  return json(404, {});
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AeRailMaster sessionId={SESSION} />
    </QueryClientProvider>,
  );
}

function posts(): unknown[] {
  return mocks.fetch.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as unknown);
}

describe("AeRailMaster", () => {
  beforeEach(() => {
    current = modeBody();
    mocks.sources = [];
    mocks.fetch.mockReset();
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(route(url, init)),
    );
  });
  afterEach(cleanup);

  it("shows the mode, deploy, wake-ups and cost groups with helper text", async () => {
    renderPanel();
    const ask = await screen.findByRole("radio", { name: "Ask first" });
    expect(ask.getAttribute("aria-checked")).toBe("true");
    expect(ask.getAttribute("title")).toMatch(/waits for your yes/);
    expect(screen.getByTestId("ae-rail-master-deploy").textContent).toContain(
      "Held to 17:32 · 3 merged waiting",
    );
    await waitFor(() =>
      expect(screen.getByTestId("ae-rail-master-wakes").textContent).toContain("2 check-ins today"),
    );
    expect(screen.getByRole("group", { name: "Check-ins" }).textContent).toMatch(
      /quiet hours are skipped/,
    );
    expect(screen.getByTestId("ae-rail-master-cost").textContent).toContain("not today's spend");
    for (const id of ["mode", "deploy", "wakes", "cost"]) {
      expect(screen.getByTestId(`ae-rail-master-${id}`).querySelector("p")).not.toBeNull();
    }
  });

  it("posts Steer on a click", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Steer" }));
    await waitFor(() => expect(posts()).toEqual([{ mode: "steer" }]));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Steer" }).getAttribute("aria-checked")).toBe(
        "true",
      ),
    );
  });

  it("asks for an end time before Away and posts it only on Hand over", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Away" }));
    expect(posts()).toEqual([]);
    const handover = screen.getByTestId("ae-rail-master-handover");
    expect(handover.textContent).toContain("May: everything in Steer");
    expect(handover.textContent).toContain("Never: force push");
    fireEvent.change(screen.getByLabelText("Away ends at"), { target: { value: "08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const sent = posts()[0] as { mode: string; away_until: number };
    expect(sent.mode).toBe("away");
    const end = new Date(sent.away_until * 1000);
    expect([end.getHours(), end.getMinutes()]).toEqual([8, 0]);
    expect(sent.away_until * 1000).toBeGreaterThan(Date.now());
    await waitFor(() =>
      expect(screen.getByTestId("ae-rail-master-mode-hint").textContent).toMatch(/Away until/),
    );
  });

  it("Steer only leaves the hand-over without Away", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Away" }));
    fireEvent.click(screen.getByRole("button", { name: "Steer only" }));
    await waitFor(() => expect(posts()).toEqual([{ mode: "steer" }]));
  });

  it("turns Away off where the server has no browser check", async () => {
    current = modeBody({ away_available: false });
    renderPanel();
    const away = await screen.findByRole("radio", { name: "Away" });
    expect((away as HTMLButtonElement).disabled).toBe(true);
    expect(away.getAttribute("title")).toMatch(/browser sign-in check/);
    fireEvent.click(away);
    expect(posts()).toEqual([]);
  });

  it("shows the server's refusal", async () => {
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "POST"
          ? json(403, { error: { message: "Away needs the browser sign-in check." } })
          : route(url, init),
      ),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Steer" }));
    expect(await screen.findByText("Away needs the browser sign-in check.")).toBeTruthy();
  });

  it("shows the deploy line as unknown when its reads failed", async () => {
    mocks.sources = ["merged pull requests: TimeoutError"];
    renderPanel();
    const deploy = await screen.findByTestId("ae-rail-master-deploy-unknown");
    expect(deploy.textContent).toContain("Held to 17:32 · merged waiting unknown");
    expect(deploy.textContent).toContain("merged pull requests: TimeoutError");
    cleanup();
    mocks.sources = ["admin state: refused (403)"];
    renderPanel();
    expect((await screen.findByTestId("ae-rail-master-deploy-unknown")).textContent).toContain(
      "Hold unknown · merged waiting unknown",
    );
    cleanup();
    mocks.sources = ["the Parking Lot: down"];
    renderPanel();
    expect(screen.getByTestId("ae-rail-master-deploy").textContent).toContain(
      "Held to 17:32 · 3 merged waiting",
    );
    expect(screen.queryByTestId("ae-rail-master-deploy-unknown")).toBeNull();
  });

  it("is one Tab stop, and arrow keys move and select (Away only opens the hand-over)", async () => {
    renderPanel();
    const ask = await screen.findByRole("radio", { name: "Ask first" });
    const off = screen.getByRole("radio", { name: "Off" });
    const steer = screen.getByRole("radio", { name: "Steer" });
    const away = screen.getByRole("radio", { name: "Away" });
    expect([off.tabIndex, ask.tabIndex, steer.tabIndex, away.tabIndex]).toEqual([-1, 0, -1, -1]);
    fireEvent.keyDown(ask, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(off);
    await waitFor(() => expect(posts()).toEqual([{ mode: "off" }]));
    await waitFor(() => expect((off as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(off, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(away);
    expect(screen.getByTestId("ae-rail-master-handover")).toBeTruthy();
    expect(posts()).toEqual([{ mode: "off" }]);
    expect(away.tabIndex).toBe(0);
    fireEvent.keyDown(away, { key: "ArrowRight" });
    expect(document.activeElement).toBe(off);
    await waitFor(() => expect(posts()).toEqual([{ mode: "off" }, { mode: "off" }]));
    await waitFor(() => expect((off as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(off, { key: "ArrowDown" });
    expect(document.activeElement).toBe(ask);
    await waitFor(() =>
      expect(posts()).toEqual([{ mode: "off" }, { mode: "off" }, { mode: "ask" }]),
    );
  });

  it("shows four modes with Off first, and Off's helper text when Off is on", async () => {
    current = modeBody({ mode: "off" });
    renderPanel();
    const off = await screen.findByRole("radio", { name: "Off" });
    const names = screen.getAllByRole("radio").map((r) => r.textContent);
    expect(names).toEqual(["Off", "Ask first", "Steer", "Away"]);
    expect(off.getAttribute("aria-checked")).toBe("true");
    const hint = screen.getByTestId("ae-rail-master-mode-hint").textContent ?? "";
    expect(hint).toMatch(/Nothing runs by itself/);
    expect(hint).toMatch(/no check-ins, brief or notes/);
    expect(hint).toMatch(/cards at the top still update/);
    expect(hint).toMatch(/answers only when you write/);
  });

  it("posts Off on a click", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Off" }));
    await waitFor(() => expect(posts()).toEqual([{ mode: "off" }]));
    await waitFor(() =>
      expect(screen.getByTestId("ae-rail-master-mode-hint").textContent).toMatch(
        /Nothing runs by itself/,
      ),
    );
  });

  it("says the hand-over returns to the mode held now", async () => {
    current = modeBody({ mode: "steer" });
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Away" }));
    expect(screen.getByTestId("ae-rail-master-handover-returns").textContent).toBe(
      "Afterwards it returns to Steer.",
    );
  });

  it("in Away, the hand-over names the mode the server will return to", async () => {
    current = modeBody({ mode: "away", away_until: Date.now() / 1000 + 3600, previous: "off" });
    renderPanel();
    const away = await screen.findByRole("radio", { name: "Away" });
    await waitFor(() => expect(away.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(away);
    expect(screen.getByTestId("ae-rail-master-handover-returns").textContent).toBe(
      "Afterwards it returns to Off.",
    );
  });

  it("keeps the pill on the current mode while Away waits for its confirm", async () => {
    current = modeBody({ mode: "steer" });
    renderPanel();
    const away = await screen.findByRole("radio", { name: "Away" });
    fireEvent.click(away);
    expect(screen.getByRole("radio", { name: "Steer" }).getAttribute("aria-checked")).toBe("true");
    expect(away.getAttribute("aria-checked")).toBe("false");
    expect(away.getAttribute("data-ae-pending")).toBe("true");
    expect(away.className).toMatch(/ring-1/);
    expect(away.className).not.toMatch(/bg-background shadow-sm/);
  });

  it("in Away, a second click offers to change the end time", async () => {
    current = modeBody({ mode: "away", away_until: Date.now() / 1000 + 3600, previous: "ask" });
    renderPanel();
    const away = await screen.findByRole("radio", { name: "Away" });
    await waitFor(() => expect(away.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(away);
    expect(away.getAttribute("data-ae-pending")).toBeNull();
    const handover = screen.getByTestId("ae-rail-master-handover");
    expect(handover.textContent).toContain("Change the end time to");
    expect(handover.textContent).not.toContain("Hand over until");
    expect(handover.textContent).not.toMatch(/\?/);
    expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hand over" })).toBeNull();
  });

  it("before Away, the confirm still says Hand over, with no bare question mark", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Away" }));
    const handover = screen.getByTestId("ae-rail-master-handover");
    expect(handover.textContent).toContain("Hand over until");
    expect(handover.textContent).not.toMatch(/\?/);
    expect(screen.getByRole("button", { name: "Hand over" })).toBeTruthy();
  });

  it("in Away, the hint says which mode it goes back to", async () => {
    const until = Date.now() / 1000 + 3600;
    current = modeBody({ mode: "away", away_until: until, previous: "off" });
    const { unmount } = renderPanel();
    await waitFor(() =>
      expect(screen.getByTestId("ae-rail-master-mode-hint").textContent).toMatch(
        /Then back to Off\.$/,
      ),
    );
    unmount();
    current = modeBody({ mode: "away", away_until: until, previous: "auto" });
    renderPanel();
    await waitFor(() =>
      expect(screen.getByTestId("ae-rail-master-mode-hint").textContent).toMatch(
        /Then back to Ask first\.$/,
      ),
    );
  });

  it("names the day when the Away end is not today", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Away" }));
    const now = new Date();
    const earlier = `${String(Math.max(now.getHours() - 1, 0)).padStart(2, "0")}:00`;
    fireEvent.change(screen.getByLabelText("Away ends at"), { target: { value: earlier } });
    expect(screen.getByTestId("ae-rail-master-handover-end").textContent).toMatch(
      /^Ends tomorrow at /,
    );
  });

  it("says what failed when the server cannot be reached, and clears it on the hand-over", async () => {
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve(route(url, init)),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Steer" }));
    const error = await screen.findByText(/Could not reach the server, so the mode did not change/);
    expect(error.textContent).not.toContain("Failed to fetch");
    fireEvent.click(screen.getByRole("radio", { name: "Away" }));
    await waitFor(() => expect(screen.queryByText(/Could not reach the server/)).toBeNull());
  });

  it("turns a server error into a sentence with what to do", async () => {
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? json(502, {}) : route(url, init)),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Steer" }));
    expect(
      await screen.findByText(/server failed while changing the mode.*\(502\)\. Try again/),
    ).toBeTruthy();
  });

  it("reads cost only from this chat's own store", async () => {
    useChatStore.setState({
      conversationId: "other",
      sessionCostUsd: 9,
      sessionUsageByModel: null,
      tokensUsed: null,
      contextWindow: null,
    });
    renderPanel();
    expect(screen.getByTestId("ae-rail-master-cost").textContent).toContain("Not read yet");
    cleanup();
    useChatStore.setState({ conversationId: SESSION, tokensUsed: 50_000, contextWindow: 200_000 });
    renderPanel();
    expect(screen.getByTestId("ae-rail-master-cost").textContent).toContain("context 25% used");
  });
});

describe("runningTokens", () => {
  const usage = (total: number | null) => ({
    inputTokens: null,
    outputTokens: null,
    totalTokens: total,
    cacheReadInputTokens: null,
    cacheCreationInputTokens: null,
    totalCostUsd: null,
  });
  it("sums every model and is unknown when any is", () => {
    expect(runningTokens({ a: usage(1000), b: usage(500) })).toBe(1500);
    expect(runningTokens({ a: usage(1000), b: usage(null) })).toBeNull();
    expect(runningTokens(null)).toBeNull();
  });
});
