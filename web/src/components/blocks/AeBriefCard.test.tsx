import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AePrs from "@/lib/aePrs";

const mocks = vi.hoisted(() => ({ fetchPr: vi.fn(), merge: vi.fn() }));
vi.mock("@/lib/aePrs", async (orig) => ({
  ...(await orig<typeof AePrs>()),
  fetchAePrCard: mocks.fetchPr,
  mergeAePr: mocks.merge,
}));

import { aeBriefAnsweredLine, aeBriefCardOf } from "@/lib/aeBriefCard";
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
    const bad = (patch: (c: Record<string, unknown>) => void) => {
      const s = schema();
      patch(s["x-ae-card"] as Record<string, unknown>);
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
    expect(screen.getByRole("button", { name: "Merge" })).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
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
