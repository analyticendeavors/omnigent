// Tests for a look card's Approve: it shows the pull request the server bound to the card (repo,
// number, title, short head SHA), posts with the browser's cookie and no body fields, and shows
// the server's refusal sentence.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import { AeLookApprove } from "./AeLookApprove";
import { aeLookBinding } from "@/lib/aeLookApprove";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const BOUND = { repo: "acme/widgets", number: 42, sha: SHA, title: "Fix the widget menu" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderApprove() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const binding = aeLookBinding(BOUND);
  if (!binding) throw new Error("binding");
  return render(
    <QueryClientProvider client={client}>
      <AeLookApprove cardId="card1" binding={binding} />
    </QueryClientProvider>,
  );
}

describe("aeLookBinding", () => {
  it("reads the server's binding and refuses anything malformed", () => {
    expect(aeLookBinding(BOUND)).toEqual(BOUND);
    expect(aeLookBinding({ ...BOUND, title: "" })?.title).toBeNull();
    expect(aeLookBinding(null)).toBeNull();
    expect(aeLookBinding({ ...BOUND, repo: "no-slash" })).toBeNull();
    expect(aeLookBinding({ ...BOUND, number: 0 })).toBeNull();
    expect(aeLookBinding({ ...BOUND, sha: "not a sha" })).toBeNull();
  });
});

describe("AeLookApprove", () => {
  beforeEach(() => {
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue(json(200, {}));
  });
  afterEach(cleanup);

  it("shows the bound pull request beside the button", () => {
    renderApprove();
    const pr = screen.getByTestId("ae-q-look-pr");
    expect(pr.textContent).toBe("acme/widgets#42Fix the widget menu0123456");
    expect(pr.getAttribute("href")).toBe("https://github.com/acme/widgets/pull/42");
  });

  it("approves with a cookie POST and an empty body", async () => {
    renderApprove();
    fireEvent.click(screen.getByTestId("ae-q-look-approve"));
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approved"),
    );
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/v1/ae/cards/card1/approve-look");
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
  });

  it("shows the server's refusal sentence", async () => {
    mocks.fetch.mockResolvedValue(
      json(409, {
        error: { message: "The head moved since the card was filed; nothing was approved." },
      }),
    );
    renderApprove();
    fireEvent.click(screen.getByTestId("ae-q-look-approve"));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(
      "The head moved since the card was filed; nothing was approved.",
    );
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve");
  });
});
