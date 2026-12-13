import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

import { authenticatedFetch } from "@/lib/identity";
import type { AePrCard } from "@/lib/aePrs";
import { AePrDeployStatus } from "./AePrDeployStatus";

const merged = { state: "merged" } as AePrCard;

const RELEASE = "analyticendeavors/omnigent-ae";

// The server's answer per repo: the release repo gets `state`, any other `unknown` with release false.
function renderFold(prs: { repo: string; number: number }[], state: string) {
  vi.mocked(authenticatedFetch).mockImplementation(async (input) =>
    String(input).includes(`/${RELEASE}/`)
      ? new Response(
          JSON.stringify({ state, release: true, running: "ae-v0.18.0.32", mid_turn: 0 }),
        )
      : new Response(
          JSON.stringify({ state: "unknown", release: false, running: null, mid_turn: 0 }),
        ),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AePrDeployStatus prs={prs.map((pr) => ({ ...pr, card: merged }))} />
    </QueryClientProvider>,
  );
}

function renderStatus(repo: string, state: string) {
  return renderFold([{ repo, number: 179 }], state);
}

beforeEach(() => vi.mocked(authenticatedFetch).mockReset());
afterEach(cleanup);

describe("AePrDeployStatus", () => {
  it("says waiting for deploy until the running release has the merge", async () => {
    renderStatus("analyticendeavors/omnigent-ae", "waiting");
    expect((await screen.findByTestId("ae-pr-deploy-status")).textContent).toBe(
      "waiting for deploy",
    );
  });

  it("names the release once live", async () => {
    renderStatus("analyticendeavors/omnigent-ae", "live");
    expect((await screen.findByTestId("ae-pr-deploy-status")).textContent).toBe(
      "live in ae-v0.18.0.32",
    );
  });

  it("shows nothing for another repo, which the server answers unknown", async () => {
    const { container } = renderStatus("o/other", "waiting");
    await waitFor(() => expect(authenticatedFetch).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(container.textContent).toBe("");
  });

  it("still says live when a merged pull request of another repo sits in the same fold", async () => {
    renderFold(
      [
        { repo: RELEASE, number: 179 },
        { repo: "o/other", number: 5 },
      ],
      "live",
    );
    expect((await screen.findByTestId("ae-pr-deploy-status")).textContent).toBe(
      "live in ae-v0.18.0.32",
    );
  });
});
