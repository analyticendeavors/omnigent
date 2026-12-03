import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  retry: vi.fn(),
  id: "m".repeat(32),
  roles: { data: {} as { master_alerts?: boolean } },
}));
vi.mock("@/hooks/useAeRoles", () => ({ useAeRoles: () => mocks.roles }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));
vi.mock("@/lib/sessionsApi", () => ({ retrySession: mocks.retry }));
vi.mock("@/store/chatStore", () => ({
  useChatStore: (select: (s: { conversationId: string }) => unknown) =>
    select({ conversationId: mocks.id }),
}));

import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { AeMasterLiveCard } from "./AeMasterLiveCard";

const A = "a".repeat(32);
const B = "b".repeat(32);
const card = (over: Record<string, unknown> = {}) => ({
  v: 1,
  as_of: "2026-12-03T17:52:00Z",
  working: { n: 6, limit: 4, over: true },
  stopped: [
    { id: A, t: "Stopped one" },
    { id: B, t: "<img src=x onerror=alert(1)> two" },
  ],
  stopped_more: 0,
  deploy: {
    held: true,
    until: null,
    running: "v1",
    merged: [{ url: "javascript:alert(1)", n: 744 }],
    merged_more: 0,
  },
  prs: [
    { url: "https://github.com/o/r/pull/748", n: 748, ci: "pass" },
    { url: "https://evil.test/o/r/pull/9", n: 9, ci: "fail" },
  ],
  prs_more: 0,
  waiting: 0,
  sources: [],
  ...over,
});

function tree(qc: QueryClient) {
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AeMasterLiveCard />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderCard(masterId: string | null = mocks.id) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: masterId, waiting: 0, unseen: false });
  const view = render(tree(qc));
  return { ...view, rerenderCard: () => view.rerender(tree(qc)) };
}

beforeEach(() => {
  window.localStorage.clear();
  mocks.id = "m".repeat(32);
  mocks.roles.data = {};
  mocks.fetch.mockReset();
  mocks.retry.mockReset();
  mocks.fetch.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(card()))));
});
afterEach(cleanup);

describe("AeMasterLiveCard", () => {
  it("draws titles as text and links only the expected addresses", async () => {
    const { container } = renderCard();
    await screen.findByTestId("ae-live-card");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)> two/)).toBeTruthy();
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://github.com/o/r/pull/748");
    expect(hrefs).toContain(`/c/${A}`);
    expect(hrefs.some((h) => h?.startsWith("javascript:") || h?.includes("evil.test"))).toBe(false);
    expect(screen.getByText("#744").tagName).toBe("SPAN"); // the javascript: link shows as text
    expect(fetchedUrls()).toEqual(["/v1/ae/fleet-state?view=card"]);
  });

  it("reads nothing outside the master chat", async () => {
    renderCard("z".repeat(32));
    await new Promise<void>((r) => {
      setTimeout(r, 20);
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ae-live-card")).toBeNull();
  });

  it("does not keep showing the cached card in another chat", async () => {
    const view = renderCard();
    await screen.findByTestId("ae-live-card");
    mocks.id = "z".repeat(32);
    view.rerenderCard();
    expect(screen.queryByTestId("ae-live-card")).toBeNull();
  });

  it("the Live card switch hides the card and stops the poll once it is off", async () => {
    const view = renderCard();
    await screen.findByTestId("ae-live-card");
    mocks.roles.data = { master_alerts: false };
    view.rerenderCard();
    expect(screen.queryByTestId("ae-live-card")).toBeNull();
    const calls = mocks.fetch.mock.calls.length;
    await new Promise<void>((r) => {
      setTimeout(r, 20);
    });
    expect(mocks.fetch.mock.calls.length).toBe(calls);
    mocks.roles.data = { master_alerts: true };
    view.rerenderCard();
    expect(await screen.findByTestId("ae-live-card")).toBeTruthy();
  });

  it("wraps a long title on a phone and keeps it to one line on wider screens", async () => {
    const long = "A very long session title that would wrap on a phone screen for sure";
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(card({ stopped: [{ id: A, t: long }] })))),
    );
    renderCard();
    const link = await screen.findByTitle(long);
    expect(link.textContent).toBe(long);
    const classes = link.className.split(/\s+/);
    expect(classes).toContain("md:truncate");
    expect(classes.some((c) => c === "truncate" || c.startsWith("max-w-"))).toBe(false);
  });

  it("keeps the failed-read warning first on the collapsed line", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify(card({ waiting: 2, sources: ["pull requests: refused (403)"] })),
        ),
      ),
    );
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Now/ }));
    const fields = Array.from(screen.getByTestId("ae-live-summary").children).map(
      (c) => c.textContent,
    );
    expect(fields[0]).toBe("Counts may be low");
    expect(fields[1]).toBe("· Working 6 of 4");
  });

  it("says how many resumed when some fail, and reads the card again", async () => {
    mocks.retry.mockImplementation((id: string) =>
      id === B ? Promise.reject(new Error("no")) : Promise.resolve({}),
    );
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Resume both" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1 of 2 resumed");
    await waitFor(() => expect(fetchedUrls().length).toBeGreaterThanOrEqual(2));
  });

  it("collapses to whole fields in priority order", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(card({ waiting: 1 })))),
    );
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Now/ }));
    const fields = Array.from(screen.getByTestId("ae-live-summary").children).map(
      (c) => c.textContent,
    );
    expect(fields.slice(0, 3)).toEqual(["Working 6 of 4", "· 2 stopped", "· 1 waiting"]);
  });

  it("names a failed read instead of showing a healthy empty fleet", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(card({ sources: ["pull requests: refused (403)"] }))),
      ),
    );
    renderCard();
    expect((await screen.findByTestId("ae-live-sources")).textContent).toContain("counts low");
  });

  it("resumes every listed stopped session with one button", async () => {
    mocks.retry.mockResolvedValue({});
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Resume both" }));
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledTimes(2));
    expect(mocks.retry).toHaveBeenCalledWith(A);
    expect(mocks.retry).toHaveBeenCalledWith(B);
  });

  it("collapses to one summary line and remembers it on this device", async () => {
    const first = renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Now/ }));
    expect(screen.getByTestId("ae-live-summary").textContent).toContain("Working 6 of 4");
    expect(screen.queryByTestId("ae-live-stopped")).toBeNull();
    first.unmount();
    renderCard();
    await screen.findByTestId("ae-live-summary");
  });

  it("shows nothing for an unknown version", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(card({ v: 2 })))),
    );
    renderCard();
    await new Promise<void>((r) => {
      setTimeout(r, 20);
    });
    expect(screen.queryByTestId("ae-live-card")).toBeNull();
  });
});

function fetchedUrls(): string[] {
  return mocks.fetch.mock.calls.map(([url]) => String(url));
}
