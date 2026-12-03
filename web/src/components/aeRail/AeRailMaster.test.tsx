// Tests for the master chat's slim panel: the mode switch posts only the owner's click, Away
// asks for an end time first and is off where the server refuses it, and the cost line is a
// running total for this chat only.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));
vi.mock("@/lib/aeMasterLive", () => ({
  aeLiveClock: (v: string) => v,
  useAeLiveCard: () => ({
    data: {
      deploy: { held: true, until: "17:32", running: null, merged: [{}, {}], mergedMore: 1 },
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
      expect(screen.getByTestId("ae-rail-master-wakes").textContent).toContain("2 today"),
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
