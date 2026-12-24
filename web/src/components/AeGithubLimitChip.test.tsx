import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AE_GITHUB_LIMIT_QUERY_KEY,
  aeGithubLimitText,
  aeGithubPercent,
  parseAeGithubLimit,
} from "@/lib/aeGithubLimit";
import { AeGithubLimitChip } from "./AeGithubLimitChip";

const authenticatedFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  authenticatedFetch,
}));

afterEach(() => {
  cleanup();
  authenticatedFetch.mockReset();
});

const now = () => Math.floor(Date.now() / 1000);

function answer(extra: Record<string, unknown> = {}) {
  return {
    limit: 5000,
    used: 2510,
    remaining: 2490,
    resets_at: now() + 2300,
    runs_out_at: now() + 1200,
    warn: true,
    ...extra,
  };
}

function renderChip(body: unknown, ok = true) {
  authenticatedFetch.mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <AeGithubLimitChip />
    </QueryClientProvider>,
  );
  return client;
}

describe("AeGithubLimitChip", () => {
  it("shows the share used and opens the numbers on a tap", async () => {
    renderChip(answer());
    const chip = await screen.findByRole("button", { name: "GitHub limit 50% used; show details" });
    expect(chip).toHaveTextContent("50%");
    fireEvent.click(chip);
    expect(await screen.findByText(/At this pace it runs out about/)).toBeInTheDocument();
    expect(
      screen.getByText(/2,510 of 5,000 calls for other questions used this hour/),
    ).toBeInTheDocument();
  });

  it.each([
    ["no warning", answer({ warn: false }), true],
    ["no count yet", answer({ limit: null, used: null, resets_at: null }), true],
    ["a refill that already passed", answer({ resets_at: now() - 5 }), true],
    ["a server that cannot answer", {}, false],
  ])("shows nothing for %s", async (_name, body, ok) => {
    const client = renderChip(body, ok);
    await waitFor(() =>
      expect(client.getQueryState(AE_GITHUB_LIMIT_QUERY_KEY)?.status).toBe(
        ok ? "success" : "error",
      ),
    );
    expect(screen.queryByTestId("ae-github-limit-chip")).toBeNull();
  });

  it("warns for the pull request counter alone, and names its biggest caller", async () => {
    renderChip(
      answer({
        used: 100,
        warn: false,
        graphql: answer({ used: 4600 }),
        callers: [
          { label: "Server: merge watch", calls: 900, graphql: 0 },
          { label: "Quarterly plan", calls: 1300, graphql: 1250 },
          { label: "broken" },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /GitHub limit 92% used/ }));
    expect(
      await screen.findByText(
        /4,600 of 5,000 calls for pull request questions used .* Quarterly plan, 1,250\./,
      ),
    ).toBeInTheDocument();
  });

  it("warns without numbers when GitHub only refused", async () => {
    const none = { limit: null, used: null, resets_at: null, runs_out_at: null };
    renderChip(answer({ warn: false, graphql: { ...none, remaining: 0, warn: true } }));
    const chip = await screen.findByRole("button", { name: "GitHub limit used up; show details" });
    expect(chip).toHaveTextContent("100%");
    fireEvent.click(chip);
    expect(await screen.findByText(/It refills within the hour/)).toBeInTheDocument();
    expect(screen.getByText(/No calls for pull request questions are left/)).toBeInTheDocument();
  });

  it("says the limit is used up once it is empty", async () => {
    renderChip(answer({ used: 5000, remaining: 0 }));
    const chip = await screen.findByRole("button", {
      name: "GitHub limit used up; show details",
    });
    expect(chip).toHaveTextContent("100%");
  });
});

describe("the words", () => {
  it("never says 100% while calls are left", () => {
    const state = parseAeGithubLimit(answer({ used: 4999 }));
    expect(state && aeGithubPercent(state)).toBe(99);
  });

  it("shows the counter that runs out first, an empty one before all", () => {
    const later = answer({ used: 4000, runs_out_at: now() + 900 });
    const sooner = answer({ used: 3000, runs_out_at: now() + 300 });
    const empty = answer({ used: 5000 });
    const shown = (rest: object, graphql: object) =>
      parseAeGithubLimit({ ...rest, graphql, callers: "odd" })?.asks;
    expect(shown(later, sooner)).toBe("pull request questions");
    expect(shown(sooner, later)).toBe("other questions");
    expect(shown(sooner, empty)).toBe("pull request questions");
    expect(shown(answer({ resets_at: now() - 5 }), later)).toBe("pull request questions");
  });

  it("names only the refill when the pace lasts", () => {
    const state = parseAeGithubLimit(answer({ runs_out_at: null }));
    expect(state && aeGithubLimitText(state)).toMatch(/^It refills at /);
  });
});
