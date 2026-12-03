import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), retry: vi.fn(), id: "m".repeat(32) }));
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
  ...over,
});

function renderCard(masterId: string | null = mocks.id) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: masterId, waiting: 0, unseen: false });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AeMasterLiveCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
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
