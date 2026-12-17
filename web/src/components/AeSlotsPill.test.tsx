import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/hooks/useConversations";
import { writeAeBadgeScope } from "@/lib/aeBadgeScope";
import { AE_PARKING_LOT_PATH } from "@/lib/aeLabels";
import {
  AE_HELPERS_COUNT_QUERY_KEY,
  AE_SLOT_LIMIT_QUERY_KEY,
  AE_SLOTS_USED_QUERY_KEY,
} from "@/lib/aeSlotLimit";
import type { ConversationsInfiniteData } from "@/lib/sessionListCache";
import { AeSlotsPill, readAeSlotCount } from "./AeSlotsPill";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

// No server answer unless a test gives one: the pill counts in the browser.
beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
});
afterEach(cleanup);

function row(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    object: "conversation",
    title: id,
    created_at: 1,
    updated_at: 1,
    labels: { "ae.status": "working" },
    permission_level: null,
    ...extra,
  };
}

function pages(rows: Conversation[]): ConversationsInfiniteData {
  return {
    pages: [
      {
        data: rows,
        first_id: rows[0]?.id ?? null,
        last_id: rows.at(-1)?.id ?? null,
        has_more: false,
      },
    ],
    pageParams: [undefined],
  };
}

function renderPill(qc: QueryClient, path = "/") {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AeSlotsPill />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("readAeSlotCount", () => {
  it("counts working, top-level, unarchived rows across every conversations list once", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["conversations", "", false],
      pages([row("a"), row("b"), row("sub", { parent_session_id: "a" })]),
    );
    qc.setQueryData(
      ["conversations", "", true],
      pages([
        row("a"),
        row("archived", { archived: true }),
        row("parked", { labels: { "ae.status": "parked" } }),
      ]),
    );
    qc.setQueryData(["project-sessions", "p"], pages([row("folder-only")]));
    expect(readAeSlotCount(qc)).toBe(2);
  });

  it("counts working helpers only when Settings counts them", () => {
    const helper = (id: string, parent: string) =>
      row(id, { labels: { "ae.status": "working", "ae.orch": parent } });
    const qc = new QueryClient();
    qc.setQueryData(
      ["conversations", "", false],
      pages([row("lead"), helper("k1", "lead"), helper("k2", "lead"), helper("o", "gone")]),
    );
    expect(readAeSlotCount(qc)).toBe(1);
    qc.setQueryData(AE_HELPERS_COUNT_QUERY_KEY, true);
    expect(readAeSlotCount(qc)).toBe(4);
  });

  it("counts a self-parented or cyclic row as a lead", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["conversations", "", false],
      pages([
        row("self", { labels: { "ae.status": "working", "ae.orch": "self" } }),
        row("r1", { labels: { "ae.status": "working", "ae.orch": "r2" } }),
        row("r2", { labels: { "ae.status": "working", "ae.orch": "r1" } }),
      ]),
    );
    expect(readAeSlotCount(qc)).toBe(3);
  });

  it("is zero with nothing cached", () => {
    expect(readAeSlotCount(new QueryClient())).toBe(0);
  });
});

describe("AeSlotsPill", () => {
  it("reads Session Dashboard n/3 and links to the Session Dashboard", () => {
    const qc = new QueryClient();
    qc.setQueryData(["conversations", "", false], pages([row("a")]));
    renderPill(qc);
    const link = screen.getByRole("link", { name: "Session Dashboard 1/3" });
    expect(link).toHaveAttribute("href", AE_PARKING_LOT_PATH);
    expect(screen.getByTestId("ae-slots-count")).toHaveAttribute("data-full", "false");
    expect(screen.getByTestId("ae-slots-count")).not.toHaveClass("bg-destructive");
  });

  it("turns red at the limit and stays red past it", () => {
    const qc = new QueryClient();
    qc.setQueryData(["conversations", "", false], pages([row("a"), row("b"), row("c")]));
    renderPill(qc);
    expect(screen.getByRole("link", { name: "Session Dashboard 3/3" })).toBeInTheDocument();
    expect(screen.getByTestId("ae-slots-count")).toHaveAttribute("data-full", "true");
    expect(screen.getByTestId("ae-slots-count")).toHaveClass("bg-destructive");

    act(() => {
      qc.setQueryData(
        ["conversations", "", false],
        pages([row("a"), row("b"), row("c"), row("d")]),
      );
    });
    expect(screen.getByRole("link", { name: "Session Dashboard 4/3" })).toBeInTheDocument();
    expect(screen.getByTestId("ae-slots-count")).toHaveAttribute("data-full", "true");
  });

  it("counts against the server's limit once it is known", () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_SLOT_LIMIT_QUERY_KEY, 4);
    qc.setQueryData(["conversations", "", false], pages([row("a"), row("b"), row("c")]));
    renderPill(qc);
    expect(screen.getByRole("link", { name: "Session Dashboard 3/4" })).toBeInTheDocument();
    expect(screen.getByTestId("ae-slots-count")).toHaveAttribute("data-full", "false");

    act(() => {
      qc.setQueryData(
        ["conversations", "", false],
        pages([row("a"), row("b"), row("c"), row("d")]),
      );
    });
    expect(screen.getByRole("link", { name: "Session Dashboard 4/4" })).toBeInTheDocument();
    expect(screen.getByTestId("ae-slots-count")).toHaveAttribute("data-full", "true");
  });

  it("shows helpers in the pill once the setting is on", () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_HELPERS_COUNT_QUERY_KEY, true);
    qc.setQueryData(
      ["conversations", "", false],
      pages([row("lead"), row("k1", { labels: { "ae.status": "working", "ae.orch": "lead" } })]),
    );
    renderPill(qc);
    expect(screen.getByRole("link", { name: "Session Dashboard 2/3" })).toBeInTheDocument();
    act(() => {
      qc.setQueryData(AE_HELPERS_COUNT_QUERY_KEY, false);
    });
    expect(screen.getByRole("link", { name: "Session Dashboard 1/3" })).toBeInTheDocument();
  });

  it("repaints when the cache changes", () => {
    const qc = new QueryClient();
    renderPill(qc);
    expect(screen.getByRole("link", { name: "Session Dashboard 0/3" })).toBeInTheDocument();

    act(() => {
      qc.setQueryData(["conversations", "", false], pages([row("a"), row("b")]));
    });
    expect(screen.getByRole("link", { name: "Session Dashboard 2/3" })).toBeInTheDocument();

    act(() => {
      qc.setQueryData(
        ["conversations", "", false],
        pages([row("a", { labels: { "ae.status": "parked" } })]),
      );
    });
    expect(screen.getByRole("link", { name: "Session Dashboard 0/3" })).toBeInTheDocument();
  });

  it("is the active row on either Dashboard route and nowhere else", () => {
    const qc = new QueryClient();
    renderPill(qc, "/extensions/analyticendeavors.parking-lot/your-move");
    expect(screen.getByRole("link", { name: "Session Dashboard 0/3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    cleanup();
    renderPill(qc, "/c/abc");
    expect(screen.getByRole("link", { name: "Session Dashboard 0/3" })).not.toHaveAttribute(
      "aria-current",
    );
    cleanup();
    renderPill(qc, "/extensions/analyticendeavors.parking-lot/fabric");
    expect(screen.getByRole("link", { name: "Session Dashboard 0/3" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps the installed app's icon badge on the slot count", () => {
    const setAppBadge = vi.fn(async () => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    Object.assign(navigator, { setAppBadge, clearAppBadge });
    try {
      const qc = new QueryClient();
      qc.setQueryData(["conversations", "", false], pages([row("a"), row("b")]));
      renderPill(qc);
      expect(setAppBadge).toHaveBeenLastCalledWith(2);
      act(() => {
        qc.setQueryData(["conversations", "", false], pages([]));
      });
      expect(clearAppBadge).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "setAppBadge");
      Reflect.deleteProperty(navigator, "clearAppBadge");
    }
  });
  it("badges every working session, children too, when the scope is All; the pill text stays top-level", () => {
    const setAppBadge = vi.fn(async () => undefined);
    Object.assign(navigator, { setAppBadge });
    window.localStorage.setItem("omnigent:ae-badge-scope", "all");
    try {
      const qc = new QueryClient();
      qc.setQueryData(
        ["conversations", "", false],
        pages([row("a"), row("sub", { parent_session_id: "a" })]),
      );
      renderPill(qc);
      expect(setAppBadge).toHaveBeenLastCalledWith(2);
      expect(screen.getByTestId("ae-slots-count").textContent).toMatch(/^1\//);
    } finally {
      window.localStorage.removeItem("omnigent:ae-badge-scope");
      Reflect.deleteProperty(navigator, "setAppBadge");
    }
  });

  it("re-syncs the icon badge when the scope changes while mounted", () => {
    const setAppBadge = vi.fn(async () => undefined);
    Object.assign(navigator, { setAppBadge });
    window.localStorage.removeItem("omnigent:ae-badge-scope");
    try {
      const qc = new QueryClient();
      qc.setQueryData(
        ["conversations", "", false],
        pages([row("a"), row("sub", { parent_session_id: "a" })]),
      );
      renderPill(qc);
      expect(setAppBadge).toHaveBeenLastCalledWith(1);
      act(() => writeAeBadgeScope("all"));
      expect(setAppBadge).toHaveBeenLastCalledWith(2);
    } finally {
      window.localStorage.removeItem("omnigent:ae-badge-scope");
      Reflect.deleteProperty(navigator, "setAppBadge");
    }
  });
});

describe("the server's count", () => {
  const capacity = (slots_used: number) => async () =>
    new Response(JSON.stringify({ limit: 4, helpers_count: false, slots_used }), { status: 200 });

  it("falls back before the first answer, then shows it and keeps it when a refetch fails", async () => {
    let answer: (value: Response) => void = () => {};
    mocks.fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const qc = new QueryClient();
    qc.setQueryData(["conversations", "", false], pages([row("a")]));
    renderPill(qc);
    expect(screen.getByTestId("ae-slots-count").textContent).toBe("1/3");

    await act(async () => answer(await capacity(2)()));
    await screen.findByText("2/4");

    mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(() => qc.refetchQueries({ queryKey: AE_SLOTS_USED_QUERY_KEY }));
    expect(screen.getByTestId("ae-slots-count").textContent).toBe("2/4");
  });

  it("asks again when the list changes, at most once in 5 seconds", async () => {
    vi.useFakeTimers();
    try {
      mocks.fetch.mockImplementation(capacity(1));
      const qc = new QueryClient();
      renderPill(qc);
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
      for (const ids of [["a"], ["a", "b"], ["a", "b", "c"]]) {
        act(() => {
          qc.setQueryData(["conversations", "", false], pages(ids.map((id) => row(id))));
        });
      }
      await act(() => vi.advanceTimersByTimeAsync(4_000));
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not ask while the page is hidden", () => {
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      const qc = new QueryClient();
      qc.setQueryData(AE_SLOT_LIMIT_QUERY_KEY, 3);
      qc.setQueryData(AE_HELPERS_COUNT_QUERY_KEY, false);
      renderPill(qc);
      expect(qc.getQueryState(AE_SLOTS_USED_QUERY_KEY)?.fetchStatus).toBe("idle");
      expect(qc.getQueryState(AE_SLOTS_USED_QUERY_KEY)?.dataUpdateCount).toBe(0);
    } finally {
      hidden.mockRestore();
    }
  });
});
