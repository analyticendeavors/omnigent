// Tests for a look card's Approve: it shows the pull request the server bound to the card (repo,
// number, title, short head SHA), posts with the browser's cookie and no body fields, and shows
// the server's refusal sentence. On a pull request that merges on Ask me to merge it offers
// "Looks good, merge for me" (2026-12-12): one cookie POST on the yes route with covers_look,
// a green box with Take it back (a DELETE), and today's card in every other case.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import { AeLookApprove } from "./AeLookApprove";
import { AeMergingRow } from "./AeMergeForMe";
import { AeQuestionCards } from "./AeQuestionCards";
import { aeProgressQueryKey } from "@/hooks/useAeProgress";
import { aeLookBinding } from "@/lib/aeLookApprove";
import { aeOnYou, type AeProgressView, parseAeProgress } from "@/lib/aeProgress";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { aeChatQuestions } from "@/lib/aeWaitingCards";
import { aeMergingRows } from "@/lib/aeWaitingInbox";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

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
  opts: {
    pictures?: boolean;
    sha?: string;
    ownPress?: string;
    stalled?: boolean;
    list?: AeWaitingList;
    liveHead?: string;
    filedSha?: string;
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (opts.list) client.setQueryData(AE_WAITING_QUERY_KEY, opts.list);
  const binding = aeLookBinding({ ...BOUND, sha: opts.sha ?? SHA });
  if (!binding) throw new Error("binding");
  const view = render(
    <QueryClientProvider client={client}>
      <AeLookApprove
        cardId="card1"
        binding={binding}
        sessionId={sessionId}
        pictures={opts.pictures ?? true}
        answered={answered}
        ownPress={opts.ownPress}
        stalled={opts.stalled}
        liveHead={opts.liveHead}
        filedSha={opts.filedSha}
      />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

/** The waiting list with the look card and one other question in the same chat. */
function listed(over: Partial<AeWaitingItem> = {}): AeWaitingList {
  const base = {
    text: "Sample question",
    choices: [],
    pictures: [],
    asked_at: 1,
    session_id: "sess1",
    session_title: "Sample chat one",
    url: "/c/sess1",
  };
  return {
    items: [
      { ...base, id: "card1", kind: "look", merge_pr: BOUND, ...over },
      { ...base, id: "card2", kind: "decide" },
    ] as AeWaitingItem[],
    queued: [],
    counts: { look: 1, decide: 1 },
    counts_by_session: { sess1: 2 },
    total: 2,
    degraded: [],
  } as unknown as AeWaitingList;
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

  it("approves with a cookie POST naming the head the card shows", async () => {
    renderApprove();
    fireEvent.click(screen.getByTestId("ae-q-look-approve"));
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approved"),
    );
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/v1/ae/cards/card1/approve-look");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ sha: SHA });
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

describe("AeLookApprove: the card follows the live head", () => {
  const LIVE = `f215275${"e".repeat(33)}`;
  beforeEach(() => mocks.fetch.mockReset());
  afterEach(cleanup);

  it("says commits arrived since the pictures, names the live commit and the press sends it", async () => {
    routes();
    renderApprove("sess1", false, { liveHead: LIVE });
    const merge = await screen.findByTestId("ae-q-look-merge");
    expect(screen.getByTestId("ae-q-look-moved").textContent).toBe(
      "New commits since these pictures (0123456 to f215275)",
    );
    expect(merge.textContent).toBe("Looks good, merge for me (f215275)");
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approve only (f215275)");
    fireEvent.click(merge);
    await waitFor(() => expect(calls(YES_URL, "POST")).toHaveLength(1));
    const [, init] = calls(YES_URL, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).sha).toBe(LIVE);
  });

  it("approves only the head it names: Approve only sends the live head", async () => {
    routes();
    renderApprove("sess1", false, { liveHead: LIVE });
    fireEvent.click(await screen.findByTestId("ae-q-look-approve"));
    const approve = "/v1/ae/cards/card1/approve-look";
    await waitFor(() => expect(calls(approve, "POST")).toHaveLength(1));
    const [, init] = calls(approve, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ sha: LIVE });
  });

  it("names the move from the filed head once the card itself moved", () => {
    routes();
    renderApprove(null, false, { sha: LIVE, filedSha: SHA, liveHead: LIVE });
    expect(screen.getByTestId("ae-q-look-moved").textContent).toBe(
      "New commits since these pictures (0123456 to f215275)",
    );
  });

  it("shows no note while the card is at the live head", async () => {
    routes();
    renderApprove("sess1", false, { liveHead: SHA });
    await screen.findByTestId("ae-q-look-merge");
    expect(screen.queryByTestId("ae-q-look-moved")).toBeNull();
    expect(screen.getByTestId("ae-q-look-merge").textContent).toBe("Looks good, merge for me");
  });

  it.each(["merge", "approve"])(
    "a %s refused for a moved head rereads the list and the gate and says to press again",
    async (button) => {
      const moved = json(409, {
        error: { code: "merge_head_moved", message: "New commits arrived.", head: LIVE },
      });
      routes(button === "merge" ? { post: moved } : { approve: moved });
      const { client } = renderApprove("sess1");
      const reread = vi.spyOn(client, "invalidateQueries");
      fireEvent.click(await screen.findByTestId(`ae-q-look-${button}`));
      expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(
        "It moved to f215275 just now; the card shows it now. Press again.",
      );
      expect(reread).toHaveBeenCalledWith({ queryKey: AE_WAITING_QUERY_KEY });
      expect(reread).toHaveBeenCalledWith({ queryKey: ["ae-look-gate", "acme/widgets", 42] });
    },
  );
});

describe("AeLookApprove: the press takes the card off the owner", () => {
  beforeEach(() => mocks.fetch.mockReset());
  afterEach(cleanup);

  const cached = (client: QueryClient) => client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;

  it("leaves the count and the questions at once, as a merging row with Take it back", async () => {
    routes();
    const { client } = renderApprove("sess1", false, { list: listed() });
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await waitFor(() => expect(cached(client).total).toBe(1));
    expect(cached(client).counts_by_session).toEqual({ sess1: 1 });
    expect(aeChatQuestions(cached(client).items, "sess1").map((q) => q.id)).toEqual(["card2"]);
    const [row] = aeMergingRows(cached(client).items, "sess1");
    expect(row.pr).toMatchObject({ number: 42, head: SHA, yes: { head: SHA, coversLook: true } });

    cleanup();
    render(
      <QueryClientProvider client={client}>
        <AeMergingRow pr={row.pr} sessionId="sess1" nowMs={1_765_500_000_000} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ae-merging-row").textContent).toContain("#42 merges on its own");
    fireEvent.click(screen.getByTestId("ae-merging-take-back"));
    await waitFor(() => expect(aeChatQuestions(cached(client).items, "sess1")).toHaveLength(2));
    expect(aeMergingRows(cached(client).items, "sess1")).toEqual([]);
  });

  /** The chat's progress view: a step on the look card, one on another card, one behind work. */
  const progressView = (over: object = {}) => {
    const step = { ask: "a1", kind: "wait", owner: "user", state: "needs_you", after: [] };
    return parseAeProgress({
      has_record: true,
      counts: { done: 0, total: 2, left: 2, on_you: 2, on_you_now: 2, waiting: 0, running: 0 },
      machine_unknown: 0,
      on_you_after: 2,
      asks: [
        {
          id: "a1",
          title: "Sample ask",
          checkpoints: [
            { ...step, id: "s1", name: "Look at the menu", card_id: "card1", ...over },
            { ...step, id: "s2", name: "Pick a colour", card_id: "card2" },
          ],
        },
      ],
    }) as AeProgressView;
  };

  it("takes the step linked to the card off the owner in the same press", async () => {
    routes();
    const { client } = renderApprove("sess1", false, { list: listed() });
    const key = aeProgressQueryKey("sess1");
    client.setQueryData(key, progressView());
    expect(client.getQueryData<AeProgressView>(key)!.plan).toMatchObject({ onYou: 2, waiting: 0 });
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await waitFor(() =>
      expect(client.getQueryData<AeProgressView>(key)!.plan).toMatchObject({
        onYou: 1,
        waiting: 1,
        onYouAfter: 1,
      }),
    );
    const steps = client.getQueryData<AeProgressView>(key)!.asks[0]!.checkpoints;
    expect(steps.map((step) => aeOnYou(step))).toEqual([false, true]);
  });

  it("draws a step the server calls queued as on no one", () => {
    const [first, second] = progressView({ queued: true, state: "next" }).asks[0]!.checkpoints;
    expect([aeOnYou(first!), aeOnYou(second!)]).toEqual([false, true]);
  });

  it("keeps the card on the owner when the server stored no look", async () => {
    routes({ post: json(200, { sha: SHA, at: 1_765_500_000, covers_look: false }) });
    const { client } = renderApprove("sess1", false, { list: listed() });
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-armed");
    expect(cached(client).total).toBe(2);
    expect(aeChatQuestions(cached(client).items, "sess1")).toHaveLength(2);
  });

  it("keeps the card on the owner when the yes is refused", async () => {
    routes({ post: json(409, { error: { message: "The head moved. Nothing was recorded." } }) });
    const { client } = renderApprove("sess1", false, { list: listed() });
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    expect(cached(client).total).toBe(2);
  });
});

describe("AeLookApprove: the owner's own Merge", () => {
  beforeEach(() => mocks.fetch.mockReset());
  afterEach(cleanup);

  const PR_URL = "/v1/ae/prs/acme/widgets/42";
  const prCard = (over: object = {}) => ({
    repo: "acme/widgets",
    number: 42,
    title: "Fix the widget menu",
    url: "https://github.com/acme/widgets/pull/42",
    state: "open",
    draft: false,
    head_sha: SHA,
    head_ref: "fix/menu",
    base_ref: "main",
    ci: { state: "passing", passing: 4, total: 4, failing: 0, pending: 0 },
    mergeable: { state: "clean" },
    review: { state: "none" },
    merge: { allowed: true, reason: null, methods: ["squash"], default_method: "squash" },
    ...over,
  });
  function ownRoutes(card: object) {
    routes();
    const rest = mocks.fetch.getMockImplementation()!;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === PR_URL) return Promise.resolve(json(200, card));
      if (url === `${PR_URL}/merge`) return Promise.resolve(json(200, { merged: true }));
      return rest(url, init);
    });
  }

  it("names the file, offers Merge and no yes, and merges the shown commit after a confirm", async () => {
    ownRoutes(prCard());
    const { client } = renderApprove("sess1", false, {
      ownPress: "justfile",
      list: listed({ own_press: "justfile" }),
    });
    expect(screen.getByTestId("ae-q-look-own-text").textContent).toBe(
      "This one needs your own Merge: it changes justfile, which a chat may never merge.",
    );
    const merge = screen.getByTestId("ae-q-look-own-merge");
    await waitFor(() => expect(merge).toBeEnabled());
    expect(screen.queryByTestId("ae-q-look-merge")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-approve")).toBeNull();
    expect(screen.queryByTestId("ae-q-look-take-back")).toBeNull();
    fireEvent.click(merge);
    expect(calls(`${PR_URL}/merge`)).toHaveLength(0);
    const confirm = screen.getByTestId("ae-q-look-confirm");
    fireEvent.click(within(confirm).getByRole("button", { name: "Squash into main" }));
    expect((await screen.findByTestId("ae-q-look-merged")).textContent).toBe("Merged.");
    const [, init] = calls(`${PR_URL}/merge`)[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ sha: SHA, session_id: "sess1" });
    expect(
      client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)?.items.map((i) => i.id),
    ).toEqual(["card2"]);
  });

  it("reads the pull request again as it comes up, so Merge is never off from an older read", async () => {
    ownRoutes(prCard());
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    const running = { allowed: false, reason: "CI is still running." };
    client.setQueryData(["ae-pr", BOUND.repo, BOUND.number], prCard({ merge: running }));
    render(
      <QueryClientProvider client={client}>
        <AeLookApprove cardId="card1" binding={aeLookBinding(BOUND)!} ownPress="justfile" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("ae-q-look-own-merge")).toBeEnabled());
  });

  it("says why a merge was refused in a toast when the card went first", async () => {
    const merge = held();
    ownRoutes(prCard());
    const rest = mocks.fetch.getMockImplementation()!;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      url === `${PR_URL}/merge` ? merge.answer() : rest(url, init),
    );
    const toasts = hearToasts();
    try {
      const view = renderApprove("sess1", false, { ownPress: "justfile" });
      const own = screen.getByTestId("ae-q-look-own-merge");
      await waitFor(() => expect(own).toBeEnabled());
      fireEvent.click(own);
      fireEvent.click(screen.getByRole("button", { name: "Squash into main" }));
      await waitFor(() => expect(calls(`${PR_URL}/merge`)).toHaveLength(1));
      view.unmount();
      const message = "GitHub did not merge: the base branch was modified.";
      merge.release(json(409, { error: { code: "merge_refused", message } }));
      await waitFor(() =>
        expect(toasts.seen).toEqual([
          `#42 was not merged. ${message} Look at the pull request, then press Merge again.`,
        ]),
      );
    } finally {
      toasts.stop();
    }
  });

  it.each([
    ["in a toast when new commits close the confirm", "e".repeat(40), true],
    ["in the confirm, with no toast, when it stays", SHA, false],
  ])("says why a merge was refused %s", async (_name, head, closes) => {
    const message = "New commits arrived since the card was read; look again, then merge.";
    ownRoutes(prCard());
    const rest = mocks.fetch.getMockImplementation()!;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      url === `${PR_URL}/merge`
        ? Promise.resolve(
            json(409, {
              error: { code: "merge_head_moved", message, card: prCard({ head_sha: head }) },
            }),
          )
        : rest(url, init),
    );
    const toasts = hearToasts();
    try {
      renderApprove("sess1", false, { ownPress: "justfile" });
      const merge = screen.getByTestId("ae-q-look-own-merge");
      await waitFor(() => expect(merge).toBeEnabled());
      fireEvent.click(merge);
      fireEvent.click(screen.getByRole("button", { name: "Squash into main" }));
      if (closes) {
        await waitFor(() => expect(screen.queryByTestId("ae-q-look-confirm")).toBeNull());
        expect(toasts.seen).toEqual([`#42 was not merged. ${message}`]);
      } else {
        expect((await screen.findByRole("alert")).textContent).toBe(`Not merged: ${message}`);
        expect(toasts.seen).toEqual([]);
      }
    } finally {
      toasts.stop();
    }
  });

  it.each([
    ["new commits", { head_sha: "f".repeat(40) }, /New commits arrived/],
    [
      "checks still running",
      { merge: { allowed: false, reason: "Checks are running", methods: ["squash"] } },
      /^Checks are running$/,
    ],
    ["a merged pull request", { state: "merged" }, /^Already merged\.$/],
  ])("stays off on %s and says why", async (_name, over, why) => {
    ownRoutes(prCard(over));
    renderApprove("sess1", false, { ownPress: "justfile" });
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-own-why").textContent).toMatch(why as RegExp),
    );
    expect(screen.getByTestId("ae-q-look-own-merge")).toBeDisabled();
  });

  it("says the merge stopped when the yes is in but nothing runs, with Take it back", async () => {
    ownRoutes(prCard());
    renderApprove("sess1", false, { stalled: true });
    expect(screen.getByTestId("ae-q-look-own-text").textContent).toContain(
      "Your yes is in, but the merge stopped.",
    );
    await waitFor(() => expect(screen.getByTestId("ae-q-look-own-merge")).toBeEnabled());
    expect(screen.queryByTestId("ae-q-look-armed")).toBeNull();
    fireEvent.click(screen.getByTestId("ae-q-look-take-back"));
    await waitFor(() => expect(calls(YES_URL, "DELETE")).toHaveLength(1));
  });
});

const PR_READ_URL = "/v1/ae/prs/acme/widgets/42";
const DRAFT_REFUSAL =
  "acme/widgets#42 is still a draft, so nothing was recorded. Mark it ready, then press again.";
const refusal = (message: string, over: object = {}) => json(409, { error: { message, ...over } });
/** An answer the test releases when it wants to. */
function held() {
  let release: (r: Response) => void = () => {};
  const answer = () =>
    new Promise<Response>((resolve) => {
      release = resolve;
    });
  return { answer, release: (r: Response) => release(r) };
}
/** Toasts shown while the test runs. */
function hearToasts() {
  const seen: string[] = [];
  const listen = (event: Event) => seen.push(String((event as CustomEvent).detail.content));
  window.addEventListener("omnigent:toast", listen);
  return { seen, stop: () => window.removeEventListener("omnigent:toast", listen) };
}

describe("AeLookApprove: a press never looks dead", () => {
  let toasts = hearToasts();
  beforeEach(() => {
    mocks.fetch.mockReset();
    toasts.stop();
    toasts = hearToasts();
  });
  afterEach(() => {
    toasts.stop();
    cleanup();
  });

  const cardTree = (client: QueryClient) => (
    <QueryClientProvider client={client}>
      <AeLookApprove cardId="card1" binding={BOUND} sessionId="sess1" pictures />
    </QueryClientProvider>
  );

  it("says in words that a press is on its way while the server has not answered", async () => {
    const post = held();
    routes({ post: post.answer });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    expect((await screen.findByTestId("ae-q-look-pending")).textContent).toBe(
      "Sending your yes...",
    );
    post.release(refusal(DRAFT_REFUSAL));
    await waitFor(() => expect(screen.queryByTestId("ae-q-look-pending")).toBeNull());
  });

  it("keeps a refusal that lands after the card was unmounted and drawn again", async () => {
    const post = held();
    routes({ post: post.answer });
    const { client, unmount } = renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    unmount();
    render(cardTree(client));
    post.release(refusal(DRAFT_REFUSAL));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(DRAFT_REFUSAL);
  });

  it("keeps the last refusal on screen while a second press is in flight", async () => {
    routes({ post: refusal(DRAFT_REFUSAL) });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    const post = held();
    routes({ post: post.answer });
    await waitFor(() => expect(screen.getByTestId("ae-q-look-merge")).toBeEnabled());
    fireEvent.click(screen.getByTestId("ae-q-look-merge"));
    await waitFor(() => expect(screen.getByTestId("ae-q-look-merge")).toBeDisabled());
    expect(screen.getByTestId("ae-q-look-error").textContent).toBe(DRAFT_REFUSAL);
    post.release(refusal("Another sentence."));
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-error").textContent).toBe("Another sentence."),
    );
  });

  it("says a refusal that lands while a typed reply holds the card read only", async () => {
    const post = held();
    routes({ post: post.answer });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const items = [
      { ...listed().items[0], pictures: [{ path: "/out/menu.png", session_id: "sess1" }] },
    ] as AeWaitingItem[];
    const tree = (shown: AeWaitingItem[]) => (
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <AeQuestionCards items={shown} sessionId="sess1" />
        </QueryClientProvider>
      </MemoryRouter>
    );
    const view = render(tree(items));
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    fireEvent.change(screen.getByTestId("ae-q-reply"), { target: { value: "looks fine" } });
    view.rerender(tree([]));
    expect(screen.getByTestId("ae-q-card").dataset.item).toBe("card1");
    expect(screen.queryByTestId("ae-q-look")).toBeNull();
    post.release(refusal(DRAFT_REFUSAL));
    await waitFor(() =>
      expect([...toasts.seen, screen.getByTestId("ae-q-card").textContent].join(" ")).toContain(
        DRAFT_REFUSAL,
      ),
    );
  });

  /** Route the pull request's own read beside the rest; `card` is read at each call. */
  function withPull(card: () => object | null) {
    const rest = mocks.fetch.getMockImplementation()!;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url.split("?")[0] !== PR_READ_URL) return rest(url, init);
      const body = card();
      return Promise.resolve(body ? json(200, body) : json(502, {}));
    });
  }
  const DRAFT_HELP =
    "This pull request is still a draft, so it cannot take your yes. Mark it ready, then press again.";

  it("sends nothing twice when the card is drawn again during a press", async () => {
    const post = held();
    routes({ post: post.answer });
    const { client, unmount } = renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    unmount();
    render(cardTree(client));
    const merge = screen.getByTestId("ae-q-look-merge");
    expect(merge).toBeDisabled();
    expect(screen.getByTestId("ae-q-look-pending").textContent).toBe("Sending your yes...");
    fireEvent.click(merge);
    post.release(json(200, { sha: SHA, at: 1_765_500_000, covers_look: true }));
    await screen.findByTestId("ae-q-look-armed");
    expect(calls(YES_URL, "POST")).toHaveLength(1);
    expect(toasts.seen).toEqual([]);
  });

  it("says a refusal in a toast when no card is drawn, and on the card once it is back", async () => {
    const post = held();
    routes({ post: post.answer });
    const { client, unmount } = renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    unmount();
    post.release(refusal(DRAFT_REFUSAL));
    await waitFor(() => expect(toasts.seen).toEqual([DRAFT_REFUSAL]));
    render(cardTree(client));
    expect(screen.getByTestId("ae-q-look-error").textContent).toBe(DRAFT_REFUSAL);
  });

  it.each([
    ["a draft", { state: "open", draft: true }, DRAFT_HELP],
    [
      "a merged pull request",
      { state: "merged", draft: false },
      /^This pull request is already merged/,
    ],
    ["a closed pull request", { state: "closed", draft: false }, /^This pull request is closed/],
  ])("offers no yes on %s and says what to do", async (_name, card, why) => {
    routes();
    withPull(() => card);
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(merge).toBeDisabled());
    const help = screen.getByTestId("ae-q-look-help").textContent!;
    expect(help).toMatch(why);
    expect(merge.title).toBe(help);
    expect(screen.getByTestId("ae-q-look-approve")).toBeEnabled();
    fireEvent.click(merge);
    expect(calls(YES_URL, "POST")).toHaveLength(0);
  });

  it("leaves the yes on when the pull request cannot be read", async () => {
    routes();
    withPull(() => null);
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(calls(PR_READ_URL).length).toBeGreaterThan(0));
    await tick();
    expect(merge).toBeEnabled();
  });

  it("rereads the pull request after a draft refusal, and drops the refusal when the draft ends", async () => {
    let draft = false;
    routes({ post: refusal(DRAFT_REFUSAL) });
    withPull(() => ({ state: "open", draft }));
    const { client } = renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(calls(PR_READ_URL)).toHaveLength(1));
    draft = true;
    fireEvent.click(merge);
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(DRAFT_REFUSAL);
    await waitFor(() => expect(merge).toBeDisabled());
    expect(calls(`${PR_READ_URL}?fresh=true`)).toHaveLength(1);
    expect(screen.getByTestId("ae-q-look-help").textContent).toBe(DRAFT_HELP);
    expect(screen.getByTestId("ae-q-look-error")).toBeTruthy();
    draft = false;
    await tick();
    await client.refetchQueries({ queryKey: ["ae-pr"] });
    await waitFor(() => expect(screen.queryByTestId("ae-q-look-error")).toBeNull());
    expect(merge).toBeEnabled();
  });

  it("drops a refusal once the card shows another head", async () => {
    routes({ post: refusal("Refused for this commit.") });
    const { client, unmount } = renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    unmount();
    render(
      <QueryClientProvider client={client}>
        <AeLookApprove cardId="card1" binding={{ ...BOUND, sha: "e".repeat(40) }} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it("reads Approved on a fresh card whose look is already recorded, and still offers the yes", async () => {
    routes({
      gate: json(200, {
        mode: "ask",
        ask_reason: "mode",
        owner_yes: false,
        look_approved: true,
        head: SHA,
      }),
    });
    renderApprove("sess1");
    expect(await screen.findByTestId("ae-q-look-merge")).toBeEnabled();
    const approve = screen.getByTestId("ae-q-look-approve");
    expect(approve.textContent).toBe("Approved");
    // The card is still open, so the button can close it.
    expect(approve).toBeEnabled();
    expect(approve.title).toBe("Your approval is recorded. Press to close this card.");
    fireEvent.click(approve);
    await waitFor(() => expect(screen.getByTestId("ae-q-look-approve")).toBeDisabled());
    expect(calls("/v1/ae/cards/card1/approve-look", "POST")).toHaveLength(1);
    expect(screen.getByTestId("ae-q-look-approve").textContent).toBe("Approved");
  });

  it("names the button a merged pull request's card closes with", async () => {
    const gate = { mode: "ask", ask_reason: "mode", owner_yes: false, head: SHA };
    routes({ gate: json(200, { ...gate, look_approved: true }) });
    withPull(() => ({ state: "merged", draft: false }));
    renderApprove("sess1");
    await waitFor(() =>
      expect(screen.getByTestId("ae-q-look-help").textContent).toBe(
        "This pull request is already merged, so it needs no yes. Press Approved to close this card.",
      ),
    );
    expect(screen.getByTestId("ae-q-look-approve")).toBeEnabled();
  });

  it("lets a card settled elsewhere go, and says why", async () => {
    routes({
      approve: refusal("that question was already answered or closed", { settled: true }),
    });
    const { client } = renderApprove("sess1", false, { list: listed() });
    fireEvent.click(await screen.findByTestId("ae-q-look-approve"));
    await waitFor(() =>
      expect(toasts.seen).toEqual([
        "This card was already answered or closed, so nothing was sent and it leaves your list.",
      ]),
    );
    expect(
      client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!.items.map((i) => i.id),
    ).toEqual(["card2"]);
  });

  it("keeps Take it back after a yes the server never answers", async () => {
    routes({ post: held().answer });
    renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    expect(screen.queryByTestId("ae-q-look-take-back")).toBeNull();
    vi.useFakeTimers();
    try {
      fireEvent.click(merge);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByTestId("ae-q-look-error")).toBeTruthy();
    expect(screen.getByTestId("ae-q-look-take-back")).toBeEnabled();
  });

  it("gives up on a press the server never answers", async () => {
    routes({ approve: held().answer });
    renderApprove();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId("ae-q-look-approve"));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    } finally {
      vi.useRealTimers();
    }
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toMatch(
      /^The server has not answered for a minute/,
    );
    expect(screen.getByTestId("ae-q-look-approve")).toBeEnabled();
  });

  const LATE = "The server has not answered for a minute";
  /** Press, and let the minute the card waits for an answer pass. */
  async function pressUnanswered(button: HTMLElement) {
    vi.useFakeTimers();
    try {
      fireEvent.click(button);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    } finally {
      vi.useRealTimers();
    }
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toContain(LATE);
  }
  const YES = { sha: SHA, at: 1_765_500_000, covers_look: true };
  const show = (client: QueryClient, over: object = {}, props: object = {}) => (
    <QueryClientProvider client={client}>
      <AeLookApprove
        cardId="card1"
        binding={{ ...BOUND, ...over }}
        sessionId="sess1"
        pictures
        {...props}
      />
    </QueryClientProvider>
  );
  const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

  it("ignores a yes answered after the card gave up on it and the owner took it back", async () => {
    const post = held();
    routes({ post: post.answer });
    const client = newClient();
    client.setQueryData(AE_WAITING_QUERY_KEY, listed());
    const onAnswered = vi.fn();
    render(show(client, {}, { onAnswered }));
    await pressUnanswered(await screen.findByTestId("ae-q-look-merge"));
    fireEvent.click(screen.getByTestId("ae-q-look-take-back"));
    await waitFor(() => expect(screen.queryByTestId("ae-q-look-take-back")).toBeNull());
    post.release(json(200, YES));
    await act(tick);
    await act(tick);
    expect(onAnswered).not.toHaveBeenCalled();
    const list = client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;
    expect(list.items.map((i) => i.merging ?? false)).toEqual([false, false]);
    expect(screen.queryByTestId("ae-q-look-armed")).toBeNull();
  });

  it("forgets a lost answer and its sentence for good once the card shows another head", async () => {
    const OTHER = "e".repeat(40);
    routes({ post: held().answer });
    const client = newClient();
    const view = render(show(client));
    await pressUnanswered(await screen.findByTestId("ae-q-look-merge"));
    expect(screen.getByTestId("ae-q-look-take-back")).toBeTruthy();
    const showsNothingAt = async (sha: string) => {
      view.rerender(show(client, { sha }));
      await act(tick);
      expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
      expect(screen.queryByTestId("ae-q-look-take-back")).toBeNull();
    };
    await showsNothingAt(OTHER);
    await showsNothingAt(SHA);
  });

  it("follows a moved head's refusal to the new head, and not back", async () => {
    const OTHER = "e".repeat(40);
    routes({ post: refusal("moved", { code: "merge_head_moved", head: OTHER }) });
    const client = newClient();
    const view = render(show(client));
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    view.rerender(show(client, { sha: OTHER }));
    await act(tick);
    expect(screen.getByTestId("ae-q-look-error").textContent).toMatch(/^It moved to eeeeeee/);
    view.rerender(show(client));
    await act(tick);
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it("says so when new commits overtake a press, and keeps the guard until its answer", async () => {
    const post = held();
    routes({ post: post.answer });
    const client = newClient();
    const view = render(show(client));
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    view.rerender(show(client, { sha: "e".repeat(40) }));
    await act(tick);
    expect(screen.getByTestId("ae-q-look-approve")).toBeDisabled();
    post.release(refusal("Refused for the old commit."));
    await waitFor(() => expect(screen.getByTestId("ae-q-look-approve")).toBeEnabled());
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
    expect(toasts.seen).toEqual([
      "New commits arrived while your press was on its way, so it does not count for them. Look again, then press again.",
    ]);
  });

  it("says so when a yes the server stored was overtaken by new commits", async () => {
    const post = held();
    routes({ post: post.answer });
    const client = newClient();
    const view = render(show(client));
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    view.rerender(show(client, { sha: "e".repeat(40) }));
    await act(tick);
    post.release(json(200, { sha: SHA, at: 1_765_500_000, covers_look: true }));
    await waitFor(() => expect(screen.getByTestId("ae-q-look-approve")).toBeEnabled());
    expect(toasts.seen).toEqual([
      "New commits arrived while your press was on its way, so it does not count for them. Look again, then press again.",
    ]);
  });

  it("reads the pull request again after a refused yes, however fresh the last read", async () => {
    let card = { state: "open", draft: false };
    routes({ post: refusal(DRAFT_REFUSAL) });
    withPull(() => card);
    // The app's own client keeps a read for 30 s.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    });
    render(show(client));
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(calls(PR_READ_URL)).toHaveLength(1));
    card = { state: "open", draft: true };
    fireEvent.click(merge);
    await screen.findByTestId("ae-q-look-error");
    await waitFor(() => expect(merge).toBeDisabled());
    expect(screen.getByTestId("ae-q-look-help").textContent).toBe(DRAFT_HELP);
  });

  it("brings a press's line and its outcome into view, and nothing on a plain draw", async () => {
    const seen: (string | undefined)[] = [];
    const had = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrolled(this: HTMLElement) {
      seen.push(this.dataset.testid);
    };
    try {
      let post = held();
      routes({ post: () => post.answer() });
      const client = newClient();
      const view = render(show(client));
      const press = async () => {
        await waitFor(() => expect(screen.getByTestId("ae-q-look-merge")).toBeEnabled());
        fireEvent.click(screen.getByTestId("ae-q-look-merge"));
        await screen.findByTestId("ae-q-look-pending");
      };
      await press();
      expect(seen).toEqual(["ae-q-look-pending"]);
      post.release(refusal("Refused here."));
      await screen.findByTestId("ae-q-look-error");
      expect(seen).toEqual(["ae-q-look-pending", "ae-q-look-error"]);
      // Drawn again with the refusal stored, and read again: no press, no scroll.
      view.unmount();
      render(show(client));
      await screen.findByTestId("ae-q-look-merge");
      expect(screen.getByTestId("ae-q-look-error")).toBeTruthy();
      await act(() => client.refetchQueries({ queryKey: ["ae-pr"] }));
      expect(seen).toHaveLength(2);
      post = held();
      await press();
      post.release(json(200, { sha: SHA, at: 1_765_500_000, covers_look: true }));
      await screen.findByTestId("ae-q-look-armed");
      expect(seen.slice(2)).toEqual(["ae-q-look-pending", "ae-q-look-armed"]);
    } finally {
      Element.prototype.scrollIntoView = had;
    }
  });

  it("never shows one card's refusal on another card or another pull request", async () => {
    routes({ post: refusal("Refused here.") });
    const client = newClient();
    const view = render(show(client));
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    view.rerender(show(client, {}, { cardId: "card2" }));
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
    view.rerender(show(client));
    expect(screen.getByTestId("ae-q-look-error").textContent).toBe("Refused here.");
    view.rerender(show(client, { number: 43 }));
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it("puts the yes back on when a draft was read once and the next read fails", async () => {
    let card: object | null = { state: "open", draft: true };
    routes();
    withPull(() => card);
    const { client } = renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(merge).toBeDisabled());
    card = null;
    await client.refetchQueries({ queryKey: ["ae-pr"] });
    await waitFor(() => expect(merge).toBeEnabled());
    expect(screen.getByTestId("ae-q-look-help").textContent).not.toBe(DRAFT_HELP);
  });

  it.each([
    [
      "closed pull request's",
      "acme/widgets#42 is not open; nothing was recorded.",
      { state: "closed", draft: false },
    ],
    ["draft's", DRAFT_REFUSAL, { state: "open", draft: true }],
  ])("ends a %s refusal once its cause ends, and never brings it back", async (_name, why, bad) => {
    let card: object = { state: "open", draft: false };
    routes({ post: refusal(why) });
    withPull(() => card);
    const { client } = renderApprove("sess1");
    const merge = await screen.findByTestId("ae-q-look-merge");
    await waitFor(() => expect(calls(PR_READ_URL)).toHaveLength(1));
    const reread = async (next: object) => {
      card = next;
      await act(tick);
      await act(() => client.refetchQueries({ queryKey: ["ae-pr"] }));
    };
    card = bad;
    fireEvent.click(merge);
    await screen.findByTestId("ae-q-look-error");
    await waitFor(() => expect(merge).toBeDisabled());
    expect(screen.getByTestId("ae-q-look-error").textContent).toBe(why);
    await reread({ state: "open", draft: false });
    await waitFor(() => expect(screen.queryByTestId("ae-q-look-error")).toBeNull());
    await reread(bad);
    await waitFor(() => expect(merge).toBeDisabled());
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it("keeps the sentence of a Take it back that got no answer, whatever the earlier yes says", async () => {
    // The gate's read may still be its cache from before the press, so it settles nothing yet.
    const gate = { mode: "ask", ask_reason: "mode", owner_yes: false, head: SHA };
    let yes = false;
    routes({
      gate: () => Promise.resolve(json(200, { ...gate, owner_yes: yes })),
      del: held().answer,
    });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-armed");
    yes = true;
    await pressUnanswered(screen.getByTestId("ae-q-look-take-back"));
    await act(tick);
    expect(screen.getByTestId("ae-q-look-error").textContent).toContain(LATE);
    expect(screen.getByTestId("ae-q-look-take-back")).toBeEnabled();
  });

  it("ends a lost answer's sentence once a later read reports the yes", async () => {
    let yes = false;
    routes({
      gate: () =>
        Promise.resolve(json(200, { mode: "ask", ask_reason: "mode", owner_yes: yes, head: SHA })),
      post: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const { client } = renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    expect((await screen.findByTestId("ae-q-look-error")).textContent).toBe(
      "We could not confirm the yes. Take it back to be sure.",
    );
    yes = true;
    await act(tick);
    await act(() => client.refetchQueries({ queryKey: ["ae-look-gate"] }));
    await screen.findByTestId("ae-q-look-armed");
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it("clears the refusal when a second press succeeds", async () => {
    routes({ post: refusal("Refused once.") });
    renderApprove("sess1");
    fireEvent.click(await screen.findByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-error");
    routes();
    await waitFor(() => expect(screen.getByTestId("ae-q-look-merge")).toBeEnabled());
    fireEvent.click(screen.getByTestId("ae-q-look-merge"));
    await screen.findByTestId("ae-q-look-armed");
    expect(screen.queryByTestId("ae-q-look-error")).toBeNull();
  });

  it.each([
    ["Approve only", "ae-q-look-approve", "Saving your approval...", "POST"],
    ["Take it back", "ae-q-look-take-back", "Taking your yes back...", "DELETE"],
  ])("says %s is on its way and sends it once", async (_name, button, words, method) => {
    const answer = held();
    const take = method === "DELETE";
    routes(take ? { del: answer.answer } : { approve: answer.answer });
    const client = newClient();
    const view = render(show(client));
    await screen.findByTestId("ae-q-look-merge");
    if (take) {
      fireEvent.click(screen.getByTestId("ae-q-look-merge"));
      await screen.findByTestId("ae-q-look-armed");
    }
    fireEvent.click(screen.getByTestId(button));
    expect((await screen.findByTestId("ae-q-look-pending")).textContent).toBe(words);
    view.unmount();
    render(show(client));
    expect(screen.getByTestId("ae-q-look-pending").textContent).toBe(words);
    expect(screen.getByTestId(button)).toBeDisabled();
    fireEvent.click(screen.getByTestId(button));
    answer.release(json(200, {}));
    await waitFor(() => expect(screen.queryByTestId("ae-q-look-pending")).toBeNull());
    const url = take ? YES_URL : "/v1/ae/cards/card1/approve-look";
    expect(calls(url, method)).toHaveLength(1);
  });
});
