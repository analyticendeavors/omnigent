import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AePrs from "@/lib/aePrs";

const mocks = vi.hoisted(() => ({ fetchPr: vi.fn(), merge: vi.fn() }));
vi.mock("@/lib/aePrs", async (orig) => ({
  ...(await orig<typeof AePrs>()),
  fetchAePrCard: mocks.fetchPr,
  mergeAePr: mocks.merge,
}));

import { aeBriefAnsweredLine, aeBriefCardOf, useAeBriefCard } from "@/lib/aeBriefCard";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { AeAnsweredBrief, AeBriefCard } from "./AeBriefCard";

const A = "a".repeat(32);
const B = "b".repeat(32);
const PR = "https://github.com/o/r/pull/733";
const schema = (over: Record<string, unknown> = {}) => ({
  type: "object",
  properties: { choice: { type: "string", enum: ["Done", "Answer 2"] } },
  "x-ae-card": {
    v: 1,
    kind: "brief",
    total: 2,
    more: 0,
    rows: [
      {
        key: "r1",
        n: 1,
        kind: "merge",
        why: "has a green pull request to merge",
        age: "7h",
        session: { id: A, title: "<b>Fabric</b> Apps" },
        pr: { url: PR, repo: "o/r", number: 733 },
      },
      {
        key: "r2",
        n: 2,
        kind: "answer",
        why: "waits on a pop-up or an approval",
        age: "3h",
        session: { id: B, title: "UI Popup" },
        value: "Answer 2",
      },
    ],
    handled: { count: 1, lines: ["Old one: merged, ready to close"] },
    watching: "Watching: 4 working (limit 4) · deploy v1 running",
    watch: { look: [], lot: [], orphans: { n: 0, prs: [] } },
    sources: [],
    done: { value: "Done", label: "Done" },
    ...over,
  },
});
const card = () => aeBriefCardOf(schema())!;

function show(onChoose = vi.fn()) {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AeBriefCard card={card()} onChoose={onChoose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onChoose;
}

beforeEach(() => {
  mocks.fetchPr.mockReset();
  mocks.merge.mockReset();
});
afterEach(cleanup);

describe("aeBriefCardOf", () => {
  it("accepts the server's shape and refuses anything off it", () => {
    expect(card().rows.map((r) => r.kind)).toEqual(["merge", "answer"]);
    interface Loose {
      rows: { pr: { url: string; repo: string }; session: { id: string }; value: string }[];
      extra?: number;
    }
    const bad = (patch: (c: Loose) => void) => {
      const s = schema();
      patch(s["x-ae-card"] as unknown as Loose);
      return aeBriefCardOf(s);
    };
    expect(bad((c) => (c.rows[0].pr.url = "https://evil.test/o/r/pull/733"))).toBeNull();
    expect(bad((c) => (c.rows[0].pr.repo = "x/y"))).toBeNull();
    expect(bad((c) => (c.rows[1].value = "Answer 9"))).toBeNull();
    expect(bad((c) => (c.rows[0].session.id = "../x"))).toBeNull();
    expect(bad((c) => (c.extra = 1))).toBeNull();
    expect(aeBriefCardOf({ ...schema(), properties: { choice: { type: "string", enum: ["Done"] } } })).toBeNull();
  });
});

describe("AeBriefCard", () => {
  it("shows Needs you first with each button, titles as text, handled and watching folded", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AeBriefCard card={card()} onChoose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Needs you · 2")).toBeTruthy();
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByRole("button", { name: "Merge o/r#733" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Answer" })).toBeTruthy();
    expect(screen.getByTestId("ae-brief-handled").textContent).toContain("I handled 1");
    expect(screen.getByTestId("ae-brief-watching").textContent).toContain("Watching:");
  });

  it("Answer sends its value once", () => {
    const onChoose = show();
    const answer = screen.getByRole("button", { name: "Answer" });
    fireEvent.click(answer);
    fireEvent.click(answer);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith({ choice: "Answer 2" });
  });

  it("Merge reads the pull request fresh and merges at its head sha", async () => {
    mocks.fetchPr.mockResolvedValue({
      repo: "o/r",
      number: 733,
      head_sha: "abc",
      state: "open",
      ci: { state: "passing" },
      mergeable: { state: "clean" },
      merge: { allowed: true, default_method: "squash", reason: null },
    });
    mocks.merge.mockResolvedValue({ merged: true });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Merge o/r#733" }));
    await waitFor(() => expect(mocks.merge).toHaveBeenCalledTimes(1));
    expect(mocks.fetchPr).toHaveBeenCalledWith("o/r", 733, true);
    expect(mocks.merge.mock.calls[0][0].head_sha).toBe("abc");
    expect(await screen.findByText("Merged")).toBeTruthy();
  });

  it("Merge stops and says why when the pull request is not ready", async () => {
    mocks.fetchPr.mockResolvedValue({
      state: "open",
      ci: { state: "failing" },
      mergeable: { state: "clean" },
      merge: { allowed: false, default_method: "squash", reason: "Checks are failing." },
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Merge o/r#733" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Checks are failing.");
    expect(mocks.merge).not.toHaveBeenCalled();
  });

  it("the answered line names what was picked", () => {
    expect(aeBriefAnsweredLine(card(), { action: "accept", content: { choice: "Answer 2" } }).text).toBe(
      "You chose to answer UI Popup",
    );
    render(<AeAnsweredBrief card={card()} response={{ action: "cancel" }} />);
    expect(screen.getByTestId("ae-brief-answered").textContent).toContain("Dismissed");
  });
});

describe("the decisions card's extra parts", () => {
  const ORPHAN = "https://github.com/o/r/pull/9";
  const withCard = (over: Record<string, unknown>) => aeBriefCardOf(schema(over))!;
  const draw = (c: ReturnType<typeof card>) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AeBriefCard card={c} onChoose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("opens the Watching fold onto the rows behind its counts", () => {
    draw(
      withCard({
        watch: {
          look: ["A build needs a look"],
          lot: ["Pay the invoice"],
          orphans: { n: 4, prs: [{ url: ORPHAN, repo: "o/r", number: 9 }] },
        },
      }),
    );
    const fold = screen.getByTestId("ae-brief-watching");
    expect(fold.textContent).toContain("To look at: A build needs a look");
    expect(fold.textContent).toContain("Parking Lot, due: Pay the invoice");
    expect(fold.textContent).toContain("4 pull requests no session owns");
    expect(fold.querySelector("a")?.getAttribute("href")).toBe(ORPHAN);
  });

  it("refuses an orphan link that is not a pull request address", () => {
    const bad = schema();
    (bad["x-ae-card"] as Record<string, unknown>).watch = {
      look: [],
      lot: [],
      orphans: { n: 1, prs: [{ url: "https://evil.test/o/r/pull/9", repo: "o/r", number: 9 }] },
    };
    expect(aeBriefCardOf(bad)).toBeNull();
  });

  it("says a read failed and marks the count as low", () => {
    draw(withCard({ sources: ["pull requests: refused (403)"] }));
    expect(screen.getByText("Needs you · 2+")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("pull requests: refused (403)");
  });

  it("names each Merge button with its pull request", () => {
    expect(screen.queryByRole("button", { name: "Merge" })).toBeNull();
    draw(card());
    expect(screen.getByRole("button", { name: "Merge o/r#733" })).toBeTruthy();
    expect(screen.getAllByText("o/r#733").length).toBeGreaterThan(0);
  });

  it("draws only for the registered tool, never for another server's pop-up", () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: "m".repeat(32), waiting: 0, unseen: false });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const run = (toolName: string | null) =>
      renderHook(() => useAeBriefCard(schema(), "m".repeat(32), false, toolName), { wrapper }).result
        .current;
    expect(run("mcp:ae")).not.toBeNull();
    expect(run("mcp:other")).toBeNull();
  });
});
