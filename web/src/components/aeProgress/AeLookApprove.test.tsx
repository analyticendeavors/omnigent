// Tests for a look card's Approve: it shows the pull request the server bound to the card (repo,
// number, title, short head SHA), posts with the browser's cookie and no body fields, and shows
// the server's refusal sentence. On a pull request that merges on Ask me to merge it offers
// "Looks good, merge for me" (2026-12-12): one cookie POST on the yes route with covers_look,
// a green box with Take it back (a DELETE), and today's card in every other case.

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

function renderApprove(
  sessionId: string | null = null,
  answered = false,
  opts: { pictures?: boolean; sha?: string } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const binding = aeLookBinding({ ...BOUND, sha: opts.sha ?? SHA });
  if (!binding) throw new Error("binding");
  return render(
    <QueryClientProvider client={client}>
      <AeLookApprove
        cardId="card1"
        binding={binding}
        sessionId={sessionId}
        pictures={opts.pictures ?? true}
        answered={answered}
      />
    </QueryClientProvider>,
  );
}

const GATE_URL = `/v1/ae/git-mode?${new URLSearchParams({ pr: "https://github.com/acme/widgets/pull/42" })}`;
const YES_URL = "/v1/ae/prs/acme/widgets/42/yes";

type Answer = Response | (() => Promise<Response>);
/** Route the mocked fetch: the gate read, the yes route (by method) and the Approve route. */
function routes(over: { gate?: Answer; post?: Answer; del?: Answer; approve?: Answer } = {}) {
  const gate = { mode: "ask", ask_reason: "mode", owner_yes: false, head: SHA };
  mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
    const pick = (a: Answer | undefined, fallback: () => Response) =>
      a === undefined
        ? Promise.resolve(fallback())
        : typeof a === "function"
          ? a()
          : Promise.resolve(a.clone());
    if (url === GATE_URL) return pick(over.gate, () => json(200, gate));
    if (url === YES_URL && init?.method === "POST")
      return pick(over.post, () => json(200, { sha: SHA, at: 1_765_500_000, covers_look: true }));
    if (url === YES_URL && init?.method === "DELETE") return pick(over.del, () => json(200, {}));
    return pick(over.approve, () => json(200, {}));
  });
}

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const calls = (url: string, method?: string) =>
  mocks.fetch.mock.calls.filter(
    ([u, init]) => u === url && (method === undefined || (init as RequestInit)?.method === method),
  );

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

describe("AeLookApprove: Looks good, merge for me", () => {
  beforeEach(() => mocks.fetch.mockReset());
  afterEach(cleanup);

  it("shows both buttons and the help line when the pull request merges on Ask me to merge", async () => {
    routes();
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    expect(merge.textContent).toBe("Looks good, merge for me");
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve only");
    expect(screen.getByTestId("ae-q-look-help").textContent).toBe(
      "One time, for this commit only. It still waits for green checks and the recorded review.",
    );
    expect(screen.getByTestId("ae-q-look-pr").textContent).toBe(
      "acme/widgets#42Fix the widget menu0123456",
    );
    const [, init] = calls(GATE_URL)[0] as [string, RequestInit];
    expect(init.credentials).toBe("same-origin");
  });

  it.each([
    ["Merge when ready", { mode: "ready", ask_reason: null, owner_yes: false, head: SHA }],
    ["Through to main", { mode: "main", ask_reason: null, owner_yes: false, head: SHA }],
    [
      "an ask from a GitHub failure",
      { mode: "ask", ask_reason: "github", owner_yes: false, head: null },
    ],
    ["an untracked ask", { mode: "ask", ask_reason: "untracked", owner_yes: false, head: SHA }],
  ])("shows today's card on %s", async (_name, body) => {
    routes({ gate: json(200, body) });
    renderApprove("sess1");
    await waitFor(() => expect(calls(GATE_URL)).toHaveLength(1));
    await tick();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-help")).toBeNull();
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve");
  });

  it("shows today's card while the read loads and when it fails", async () => {
    let release: (r: Response) => void = () => {};
    routes({
      gate: () =>
        new Promise<Response>((r) => {
          release = r;
        }),
    });
    renderApprove("sess1");
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve");
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    release(json(503, { error: { message: "store down" } }));
    await waitFor(() => expect(screen.getByTestId("ae-q-look").dataset.form).toBe("plain"));
    await tick();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    cleanup();
    routes({ gate: () => Promise.reject(new TypeError("offline")) });
    renderApprove("sess1");
    await waitFor(() => expect(calls(GATE_URL).length).toBeGreaterThan(1));
    await tick();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
  });

  it("keeps today's Answered on an answered card and offers no merge button", async () => {
    routes();
    renderApprove("sess1", true);
    await waitFor(() => expect(calls(GATE_URL)).toHaveLength(1));
    await tick();
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Answered");
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
  });

  it("sends one cookie POST with covers_look, the bound sha and the card's chat, then shows the green box", async () => {
    routes();
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    fireEvent.click(merge);
    fireEvent.click(merge);
    const box = await screen.findByTestId("ae-q-look-armed");
    expect(calls(YES_URL, "POST")).toHaveLength(1);
    const [, init] = calls(YES_URL, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      sha: SHA,
      session_id: "sess1",
      covers_look: true,
    });
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    expect(box.textContent).toMatch(/^Your look and your yes, given /);
    expect(box.textContent).toContain(
      "Commit 0123456 merges once all checks pass and the review is recorded.",
    );
    expect(screen.getByTestId("ae-q-look-take-back").textContent).toBe("Take it back");
    expect(screen.getByTestId("ae-q-look-pr")).toBeTruthy();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-approve")).toBeNull();
  });

  it("Take it back sends DELETE and returns the card to its before state", async () => {
    routes();
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    fireEvent.click(await screen.findByTestId("ae-q-look-take-back"));
    await screen.findByTestId("ae-q-look-merge");
    expect(calls(YES_URL, "DELETE")).toHaveLength(1);
    const [, init] = calls(YES_URL, "DELETE")[0] as [string, RequestInit];
    expect(init.credentials).toBe("same-origin");
    expect(screen.queryByTestId("ae-q-look-armed")).toBeNull();
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve only");
  });

  it("shows the after state on load when a yes is stored for this head", async () => {
    routes({
      gate: json(200, {
        mode: "ask",
        ask_reason: "mode",
        owner_yes: true,
        look_approved: true,
        head: SHA,
      }),
    });
    renderApprove("sess1");
    const box = await screen.findByTestId("ae-q-look-armed");
    expect(box.textContent).toContain("Your look and your yes are in");
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
  });

  it("does not show a stored yes for a different head", async () => {
    const other = "f".repeat(40);
    routes({ gate: json(200, { mode: "ask", ask_reason: "mode", owner_yes: true, head: other }) });
    renderApprove("sess1");
    await screen.findByTestId("ae-q-look-merge");
    expect(screen.queryByTestId("ae-q-look-armed")).toBeNull();
  });

  it("shows the server's sentence in red on a refusal and records nothing", async () => {
    routes({
      post: json(409, {
        error: { message: "The pull request moved to a new commit; press again." },
      }),
    });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(
      "The pull request moved to a new commit; press again.",
    );
    expect(screen.queryByTestId("ae-q-look-armed")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-take-back")).toBeNull();
    expect(screen.getByTestId("ae-q-look-merge")).toBeTruthy();
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("offline"))],
    ["a 5xx", () => Promise.resolve(json(502, {}))],
  ])("keeps Take it back after a lost answer (%s)", async (_name, post) => {
    routes({ post });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(
      "We could not confirm the yes. Take it back to be sure.",
    );
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
  });

  it("Approve only behaves as today's Approve", async () => {
    routes();
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-approve"));
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approved"),
    );
    expect(calls("/v1/ae/cards/card1/approve-look", "POST")).toHaveLength(1);
    expect(calls(YES_URL)).toHaveLength(0);
    expect((screen.getByTestId("ae-q-look-approve") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
  });

  it("offers only Approve on a card that draws no pictures", async () => {
    routes();
    renderApprove("sess1", false, { pictures: false });
    await waitFor(() => expect(calls(GATE_URL)).toHaveLength(1));
    await tick();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-help")).toBeNull();
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve");
  });

  it("offers no merge button on a card bound to a short head", async () => {
    routes();
    renderApprove("sess1", false, { sha: SHA.slice(0, 7) });
    await waitFor(() => expect(calls(GATE_URL)).toHaveLength(1));
    await tick();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve");
  });

  it("matches a stored yes to the bound head whatever the case", async () => {
    routes({
      gate: json(200, {
        mode: "ask",
        ask_reason: "mode",
        owner_yes: true,
        look_approved: true,
        head: SHA.toUpperCase(),
      }),
    });
    renderApprove("sess1");
    expect((await screen.findByTestId("ae-q-look-armed")).textContent).toContain(
      "Your look and your yes are in",
    );
  });

  it("says the look is not approved for a plain yes, and keeps Approve only and Take it back", async () => {
    routes({
      gate: json(200, {
        mode: "ask",
        ask_reason: "mode",
        owner_yes: true,
        look_approved: false,
        head: SHA,
      }),
    });
    renderApprove("sess1");
    const box = await screen.findByTestId("ae-q-look-armed");
    expect(box.textContent).toContain("Your yes is in; the look is not approved yet.");
    expect(box.textContent).not.toContain("Your look and your yes");
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve only");
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
  });

  it("takes covers_look from the server's answer, not from the press", async () => {
    routes({ post: json(200, { sha: SHA, at: 1_765_500_000, covers_look: false }) });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    expect((await screen.findByTestId("ae-q-look-armed")).textContent).toContain(
      "Your yes is in; the look is not approved yet.",
    );
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve only");
  });

  it("keeps the green box and Take it back when a later read is no longer an Ask by mode", async () => {
    let gate = { mode: "ask", ask_reason: "mode", owner_yes: false, head: SHA as string | null };
    routes({ gate: () => Promise.resolve(json(200, gate)) });
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    // The read the press starts answers with a GitHub failure.
    gate = { mode: "ask", ask_reason: "github", owner_yes: false, head: null };
    fireEvent.click(merge);
    await screen.findByTestId("ae-q-look-armed");
    await waitFor(() => expect(calls(GATE_URL)).toHaveLength(2));
    await tick();
    await tick();
    expect(screen.getByTestId("ae-q-look-armed")).toBeTruthy();
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
  });

  it("keeps Take it back after a lost press and then a failed take back", async () => {
    routes({
      post: () => Promise.reject(new TypeError("offline")),
      del: () => Promise.reject(new TypeError("offline")),
    });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    fireEvent.click(await screen.findByTestId("ae-q-look-take-back"));
    await waitFor(() => expect(calls(YES_URL, "DELETE")).toHaveLength(1));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toMatch(
      /^Could not reach the server, so the yes was not taken back/,
    );
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
  });

  it("keeps Take it back after a lost press and then Approve only", async () => {
    routes({ post: () => Promise.resolve(json(503, {})) });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    fireEvent.click(screen.getByTestId("ae-q-look-approve"));
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approved"),
    );
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
  });
});
