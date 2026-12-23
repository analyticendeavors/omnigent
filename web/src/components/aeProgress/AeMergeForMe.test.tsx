// Tests for Merge for me on a merge wait: the facts line comes only from the server's `pr`
// object, the press sends exactly the head shown with the browser's cookie, the armed box offers
// Take it back, a moved head says the yes no longer applies, and a refusal shows its sentence.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
vi.mock("@/lib/routing", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/store/chatStore", async () => {
  const { create } = await import("zustand");
  const useChatStore = create<{
    queuedMessages: { conversationId: string; text: string }[];
    enqueueFor: (conversationId: string, text: string) => void;
  }>()((set) => ({
    queuedMessages: [],
    enqueueFor: (conversationId, text) =>
      set((s) => ({ queuedMessages: [...s.queuedMessages, { conversationId, text }] })),
  }));
  return { useChatStore };
});

import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import {
  AE_MERGE_FOR_ME_CHECKING,
  AE_MERGE_FOR_ME_HELP,
  AE_MERGE_FOR_ME_MOVED,
  AE_MERGE_FOR_ME_TIMEOUT_MS,
  AE_MERGE_FOR_ME_NO_GITHUB,
  AE_MERGE_FOR_ME_UNSURE,
  AE_KEPT_ENDED_TEXT,
  aeArmedText,
  aeKeptText,
  aeMergeFacts,
  aeMergeForMeState,
  aeMergePr,
  aeMergingText,
  aeMergingWhen,
  aeNoteYes,
  aeResetSeenYes,
} from "@/lib/aeMergeForMe";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { aeCanClear, aeItemMarker } from "@/lib/aeWaitingActions";
import { aeWaitingIsCard } from "@/lib/aeWaitingCards";
import { useChatStore } from "@/store/chatStore";
import { aeProgressQueryKey } from "@/hooks/useAeProgress";
import { type AeProgressView, aeWithMerging } from "@/lib/aeProgress";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { AeMergingRow } from "./AeMergeForMe";
import { AeWaitingInbox } from "./AeWaitingInbox";

const HEAD = "4f2a9c1d0123456789abcdef0123456789abcdef";
const NEW_HEAD = "9e8d7c6b0123456789abcdef0123456789abcdef";
const PR = {
  url: "https://github.com/acme/widgets/pull/378",
  repo: "acme/widgets",
  number: 378,
  title: "Fix the widget menu",
  head: HEAD,
  state: "open",
  draft: false,
  checks_passed: 5,
  checks_total: 8,
  review_recorded: true,
  yes: null,
  look_approved: false,
};
const step = (pr: unknown): AeWaitingItem => ({
  id: "prstep:conv_a:s7",
  step_id: "s7",
  kind: "task",
  text: "Merge PR 378 on green",
  choices: [],
  pictures: [],
  session_id: "conv_a",
  session_title: "Widget build",
  asked_at: 0,
  url: "/c/conv_a",
  pr,
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderStep(pr: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (p: unknown) => (
    <QueryClientProvider client={client}>
      <AeWaitingInbox items={[step(p)]} sessionId="conv_x" nowMs={0} />
    </QueryClientProvider>
  );
  const out = render(view(pr));
  return { ...out, update: (p: unknown) => out.rerender(view(p)) };
}

beforeEach(() => {
  useChatStore.setState({ queuedMessages: [] });
  aeResetActionsInFlight();
  aeResetSeenYes();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(json(200, {}));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("aeMergePr", () => {
  it("reads the server's facts and refuses anything malformed", () => {
    const pr = aeMergePr(PR);
    expect(pr).toMatchObject({ repo: "acme/widgets", number: 378, head: HEAD, checksPassed: 5 });
    expect(aeMergePr(null)).toBeNull();
    expect(aeMergePr({ ...PR, repo: "no-slash" })).toBeNull();
    expect(aeMergePr({ ...PR, number: 0 })).toBeNull();
    expect(aeMergePr({ ...PR, url: "javascript:alert(1)" })).toBeNull();
    expect(aeMergePr({ ...PR, head: "4f2a9c1" })?.head).toBeNull();
  });

  it("says unknown for every fact not read yet", () => {
    const pr = aeMergePr({
      ...PR,
      head: null,
      checks_passed: null,
      checks_total: null,
      review_recorded: false,
    })!;
    expect(aeMergeFacts(pr)).toMatchObject({
      ref: "acme/widgets#378",
      commit: "unknown",
      checks: "checks unknown",
      checksTone: "unknown",
      review: "review unknown",
    });
    expect(aeMergeFacts(aeMergePr({ ...PR, review_recorded: false })!).review).toBe(
      "review not recorded",
    );
    expect(aeMergeFacts(aeMergePr({ ...PR, checks_passed: 8 })!).checksTone).toBe("pass");
  });

  it("is armed only while the yes names the head now", () => {
    const armed = aeMergePr({ ...PR, yes: { at: 1, head: HEAD, covers_look: false } })!;
    expect(aeMergeForMeState(armed)).toBe("armed");
    expect(aeArmedText(armed, "3:24 PM")).toEqual({
      title: "Your yes is in, 3:24 PM",
      body: "This chat merges #378 at commit 4f2a9c1 once all 8 checks pass. A new push cancels it.",
    });
    expect(
      aeMergeForMeState(aeMergePr({ ...PR, yes: { at: 1, head: NEW_HEAD, covers_look: false } })!),
    ).toBe("moved");
    aeNoteYes(PR.url, NEW_HEAD);
    expect(aeMergeForMeState(aeMergePr(PR)!)).toBe("moved");
    aeNoteYes(PR.url, null);
    expect(aeMergeForMeState(aeMergePr(PR)!)).toBe("idle");
  });

  it("treats a merge wait as a step, never a card", () => {
    const item = step(PR);
    expect(aeWaitingIsCard(item)).toBe(false);
    expect(aeCanClear(item)).toBe(true);
    expect(aeItemMarker(item)).toEqual({ type: "step", value: "s7" });
  });
});

describe("Merge for me on the waiting list", () => {
  it("shows the server's facts, the chat's words label, the button and its help line", () => {
    renderStep(PR);
    const card = within(screen.getByTestId("ae-progress-move"));
    expect(card.getByTestId("ae-row-chat-words")).toHaveTextContent("(the chat's words)");
    expect(card.getByTestId("ae-merge-facts")).toHaveTextContent(
      "acme/widgets#378commit 4f2a9c1checks 5 of 8review recorded",
    );
    const button = card.getByTestId("ae-merge-for-me-button");
    expect(button).toHaveTextContent("Merge for me");
    expect(button).toHaveAccessibleName("Merge for me: acme/widgets#378 at commit 4f2a9c1");
    expect(card.getByTestId("ae-row-done")).toBeInTheDocument();
    expect(card.getByTestId("ae-row-paste-results")).toBeInTheDocument();
    expect(card.getByTestId("ae-merge-help")).toHaveTextContent(AE_MERGE_FOR_ME_HELP);
  });

  it("posts exactly the head shown, with the browser's cookie and no bearer token", async () => {
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/v1/ae/prs/acme/widgets/378/yes");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    expect(JSON.parse(String(init.body))).toEqual({
      sha: HEAD,
      session_id: "conv_a",
      covers_look: false,
    });
  });

  it("shows the server's refusal sentence", async () => {
    fetchMock.mockResolvedValue(
      json(409, { error: { message: "The pull request's head is not that commit." } }),
    );
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    expect((await screen.findByTestId("ae-merge-error")).textContent).toBe(
      "The pull request's head is not that commit.",
    );
  });

  it("is off while the head is unknown or the pull request is a draft", () => {
    renderStep({ ...PR, head: null });
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeDisabled();
    cleanup();
    renderStep({ ...PR, draft: true });
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeDisabled();
  });

  it("arms with the green box and Take it back, which deletes with the cookie", async () => {
    renderStep({ ...PR, yes: { at: 0, head: HEAD, covers_look: false } });
    const card = within(screen.getByTestId("ae-progress-move"));
    expect(card.getByTestId("ae-merge-armed")).toHaveTextContent(
      /Your yes is in, .+This chat merges #378 at commit 4f2a9c1 once all 8 checks pass\. A new push cancels it\./,
    );
    expect(card.queryByTestId("ae-merge-for-me-button")).toBeNull();
    expect(card.queryByTestId("ae-row-done")).toBeNull();
    expect(card.queryByTestId("ae-merge-help")).toBeNull();
    fireEvent.click(card.getByTestId("ae-merge-take-back"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/v1/ae/prs/acme/widgets/378/yes");
    expect(init.method).toBe("DELETE");
    expect(init.credentials).toBe("same-origin");
  });

  it("says a new commit cancelled the yes and holds the button off for a few seconds", () => {
    vi.useFakeTimers();
    const { update } = renderStep({ ...PR, yes: { at: 0, head: HEAD, covers_look: false } });
    // The server drops a yes whose head moved: the next list has a new head and no yes.
    update({ ...PR, head: NEW_HEAD, yes: null });
    expect(screen.getByTestId("ae-merge-moved")).toHaveTextContent(AE_MERGE_FOR_ME_MOVED);
    const button = screen.getByTestId("ae-merge-for-me-button");
    expect(button).toHaveAccessibleName("Merge for me: acme/widgets#378 at commit 9e8d7c6");
    expect(button).toBeDisabled();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeEnabled();
  });

  it("arms at once from the POST answer, before (or without) a waiting-list refresh", async () => {
    fetchMock.mockResolvedValue(json(200, { yes: true, sha: HEAD, at: 100, covers_look: false }));
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    // No refresh lands in this test: the list still says no yes, as when the refresh fails.
    expect(await screen.findByTestId("ae-merge-armed")).toHaveTextContent(
      /This chat merges #378 at commit 4f2a9c1/,
    );
    expect(screen.getByTestId("ae-merge-take-back")).toBeEnabled();
    expect(screen.queryByTestId("ae-merge-for-me-button")).toBeNull();
  });

  it("never says nothing was recorded when the answer was lost, and offers Take it back", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    const error = await screen.findByTestId("ae-merge-error");
    expect(error.textContent).toBe(AE_MERGE_FOR_ME_UNSURE);
    expect(error.textContent).not.toMatch(/no yes was recorded|nothing was recorded/i);
    expect(screen.getByTestId("ae-merge-take-back")).toBeEnabled();
    cleanup();
    aeResetSeenYes();
    // A 5xx may come after the store wrote: the same unsure answer.
    fetchMock.mockResolvedValue(json(502, { error: { message: "Bad gateway" } }));
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    expect((await screen.findByTestId("ae-merge-error")).textContent).toBe(AE_MERGE_FOR_ME_UNSURE);
    expect(screen.getByTestId("ae-merge-take-back")).toBeInTheDocument();
  });

  it("says nothing was saved when GitHub did not answer, and only then", async () => {
    const answer = (status: number) =>
      fetchMock.mockResolvedValue(
        json(status, { error: { code: "github_unavailable", message: "Could not read it" } }),
      );
    answer(502);
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    const error = await screen.findByTestId("ae-merge-error");
    expect(error).toHaveTextContent(AE_MERGE_FOR_ME_NO_GITHUB);
    expect(error).toHaveClass("text-red-600");
    expect(error).not.toHaveAttribute("data-unsure");
    expect(screen.queryByTestId("ae-merge-take-back")).toBeNull();
    // The same code on another 5xx is not that answer.
    answer(503);
    await waitFor(() => expect(screen.getByTestId("ae-merge-for-me-button")).toBeEnabled());
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() =>
      expect(screen.getByTestId("ae-merge-error")).toHaveTextContent(AE_MERGE_FOR_ME_UNSURE),
    );
    expect(screen.getByTestId("ae-merge-take-back")).toBeInTheDocument();
  });

  it("keeps Take it back after a new commit, and while the head is not read says it is checking", () => {
    aeNoteYes(PR.url, HEAD);
    renderStep({ ...PR, head: NEW_HEAD });
    expect(screen.getByTestId("ae-merge-moved")).toHaveTextContent(AE_MERGE_FOR_ME_MOVED);
    expect(screen.getByTestId("ae-merge-take-back")).toBeInTheDocument();
    cleanup();
    renderStep({ ...PR, head: null });
    expect(screen.queryByTestId("ae-merge-moved")).toBeNull();
    expect(screen.getByTestId("ae-merge-checking")).toHaveTextContent(AE_MERGE_FOR_ME_CHECKING);
    expect(screen.getByTestId("ae-merge-take-back")).toBeInTheDocument();
    expect(aeMergeForMeState(aeMergePr({ ...PR, head: null })!)).toBe("checking");
  });

  it("sends one POST for a fast double click", async () => {
    fetchMock.mockReturnValue(new Promise<Response>(() => {}));
    renderStep(PR);
    const button = screen.getByTestId("ae-merge-for-me-button");
    // Both clicks land before React re-renders the button disabled.
    act(() => {
      button.click();
      button.click();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the plain step's buttons when the item carries no pull request", () => {
    renderStep(null);
    expect(screen.queryByTestId("ae-merge-for-me")).toBeNull();
    expect(screen.getByTestId("ae-row-done")).toBeInTheDocument();
  });
});

describe("a press the server holds through GitHub's limit", () => {
  const KEPT = { at: 100, head: HEAD, until: 1000 };

  it("reads the held press and its end, and refuses anything malformed", () => {
    expect(aeMergePr({ ...PR, kept: KEPT })?.kept).toEqual(KEPT);
    for (const kept of [null, {}, { ...KEPT, head: "4f2a9c1" }, { ...KEPT, until: "soon" }])
      expect(aeMergePr({ ...PR, kept })?.kept).toBeNull();
    expect(aeMergePr({ ...PR, kept_ended: "changed" })?.keptEnded).toBe("changed");
    expect(aeMergePr({ ...PR, kept_ended: "other" })?.keptEnded).toBeNull();
  });

  it("says until when, then that it is checking, and names checks still to pass", () => {
    const clock = (at: number) => `t${at}`;
    expect(aeKeptText(KEPT, clock, 500_000)).toEqual({
      title: "Your press is kept, t100",
      body: "GitHub is over its limit until t1000. Then it merges, if commit 4f2a9c1 has not changed.",
    });
    expect(aeKeptText(KEPT, clock, 1_000_000, false).body).toBe(
      "Checking with GitHub now. It merges once its checks pass, if commit 4f2a9c1 has not changed.",
    );
  });

  it("never says a yes is in, and marks the item held at once", async () => {
    fetchMock.mockResolvedValue(json(200, { yes: false, kept: true, ...KEPT, sha: HEAD }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(AE_WAITING_QUERY_KEY, {
      items: [step(PR)],
      counts: { task: 1 },
      total: 1,
      degraded: [],
    });
    render(
      <QueryClientProvider client={client}>
        <AeWaitingInbox items={[step(PR)]} sessionId="conv_x" nowMs={0} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() =>
      expect(client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)).toMatchObject({
        total: 0,
        items: [{ merging: true, pr: { yes: null, kept: KEPT } }],
      }),
    );
    expect(screen.queryByTestId("ae-merge-armed")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells the server it can show a held press", async () => {
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get("X-AE-Keep-Press")).toBe("1");
  });

  it.each([
    ["cut short", () => new Response('{"yes": false, "kept": tr', { status: 200 })],
    ["of no known shape", () => json(200, {})],
  ])("never takes an answer %s for a yes", async (_name, answer) => {
    fetchMock.mockImplementation(async () => answer());
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not confirm the yes.");
    expect(screen.queryByTestId("ae-merge-armed")).toBeNull();
  });

  it.each([200, 502])("does not wait for ever on a %s whose body never comes", async (status) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream({
        start: (c) => init.signal?.addEventListener("abort", () => c.error(new Error("aborted"))),
      });
      return new Response(body, { status });
    });
    renderStep(PR);
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await act(() => vi.advanceTimersByTimeAsync(AE_MERGE_FOR_ME_TIMEOUT_MS + 100));
    expect(screen.getByRole("alert")).toHaveTextContent("We could not confirm the yes.");
  });

  it("says on the card why it came back, and offers no Take it back for a yes that never was", () => {
    aeNoteYes(PR.url, HEAD);
    const { update } = renderStep({ ...PR, kept_ended: "unconfirmed" });
    update({ ...PR, kept_ended: "unconfirmed" });
    expect(screen.queryByTestId("ae-merge-take-back")).toBeNull();
    expect(screen.getByTestId("ae-merge-kept-ended")).toHaveTextContent(
      AE_KEPT_ENDED_TEXT.unconfirmed,
    );
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeEnabled();
  });
});

describe("a merge that merges on its own", () => {
  const armed = { ...PR, checks_passed: 1, checks_total: 4, yes: { at: 1, head: HEAD } };

  it("says what merges, its checks and when the yes came in", () => {
    const pr = aeMergePr(armed)!;
    expect(aeMergingText(pr, "10:14 AM")).toEqual({
      title: "#378 merges on its own",
      detail: "checks 1 of 4 · your yes 10:14 AM",
    });
    expect(aeMergingWhen([pr])).toBe("when 4 checks pass");
    expect(aeMergingWhen([aeMergePr({ ...armed, checks_total: 1 })!])).toBe("when 1 check passes");
    expect(aeMergingWhen([pr, pr])).toBe("when checks pass");
    expect(aeMergingWhen([aeMergePr({ ...armed, checks_total: null })!])).toBe("when checks pass");
  });

  function renderRow() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AeMergingRow pr={aeMergePr(armed)!} sessionId="conv_a" nowMs={0} />
      </QueryClientProvider>,
    );
    return within(screen.getByTestId("ae-merging-row")).getByTestId("ae-merging-take-back");
  }

  it("Take it back sends one DELETE with the cookie, however often it is pressed", async () => {
    const button = renderRow();
    expect(button).toHaveAccessibleName("Take it back: your yes to merge acme/widgets#378");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/v1/ae/prs/acme/widgets/378/yes");
    expect(init.method).toBe("DELETE");
    expect(init.credentials).toBe("same-origin");
  });

  it("notes the yes it shows, so after a new push the card says the yes no longer applies", () => {
    renderRow();
    cleanup();
    renderStep({ ...PR, head: NEW_HEAD });
    expect(screen.getByTestId("ae-merge-moved")).toHaveTextContent(AE_MERGE_FOR_ME_MOVED);
    expect(screen.getByTestId("ae-merge-for-me-button")).toBeDisabled();
  });

  it("shows a failed take back under the row and keeps the button", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const button = renderRow();
    fireEvent.click(button);
    const error = await screen.findByTestId("ae-merge-error");
    expect(screen.getByTestId("ae-merging-row")).toContainElement(error);
    expect(error).not.toHaveAttribute("data-unsure");
    await waitFor(() => expect(button).toBeEnabled());
  });
});

describe("a press leaves Your move at once", () => {
  const owner = "pr:acme/widgets#378";
  const cp = (id: string, extra: Record<string, unknown>) => ({
    id,
    owner,
    kind: "wait",
    state: "needs_you",
    merging: false,
    after: [] as string[],
    ...extra,
  });
  const progress = () =>
    ({
      asks: [
        {
          checkpoints: [
            cp("s7", {}),
            cp("s8", { owner: "pr:acme/other#1" }),
            cp("s9", { state: "done" }),
            cp("s10", { kind: "build", state: "running" }),
          ],
        },
      ],
      plan: { left: 3, onYou: 2, waiting: 0, merging: 0, onYouAfter: 2 },
    }) as unknown as AeProgressView;
  const list = () =>
    ({
      items: [
        { ...step(PR), family_root: "conv_a" },
        { ...step({ ...PR, url: "https://github.com/acme/other/pull/1" }), id: "x", kind: "task" },
      ],
      counts: { task: 2 },
      total: 2,
      counts_by_session: { conv_a: 2 },
      counts_by_family: { conv_a: 2 },
    }) as unknown as AeWaitingList;
  function seeded() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, list());
    client.setQueryData(aeProgressQueryKey("conv_a"), progress());
    render(
      <QueryClientProvider client={client}>
        <AeWaitingInbox items={[step(PR)]} sessionId="conv_x" nowMs={0} />
      </QueryClientProvider>,
    );
    return client;
  }
  const cachedList = (client: QueryClient) =>
    client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)!;

  it("marks the item merging with the yes, refolds the counts and moves only the open wait", async () => {
    fetchMock.mockResolvedValue(json(200, { yes: true, sha: HEAD, at: 100, covers_look: true }));
    const client = seeded();
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() => expect(cachedList(client).items[0]!.merging).toBe(true));
    const cached = cachedList(client);
    expect((cached.items[0]!.pr as { yes: unknown }).yes).toEqual({
      at: 100,
      head: HEAD,
      covers_look: true,
    });
    expect(cached.items[1]!.merging).toBeUndefined();
    expect(cached.total).toBe(1);
    expect(cached.counts).toEqual({ task: 1 });
    expect(cached.counts_by_session).toEqual({ conv_a: 1 });
    expect(cached.counts_by_family).toEqual({ conv_a: 1 });
    const view = client.getQueryData<AeProgressView>(aeProgressQueryKey("conv_a"))!;
    expect(view.plan).toMatchObject({ onYou: 1, merging: 1, onYouAfter: 1, waiting: 0 });
    // The settled step, the other pull request and the build step are left alone.
    expect(view.asks[0]!.checkpoints.map((c) => c.merging)).toEqual([true, false, false, false]);
  });

  it("counts a wait behind open work as waiting, not on you", () => {
    const view = progress();
    view.asks[0]!.checkpoints[0]!.after = ["s10"];
    const out = aeWithMerging(view, owner);
    expect(out.plan).toMatchObject({ onYou: 2, waiting: 0, merging: 1, onYouAfter: 1 });
    expect(aeWithMerging(out, owner)).toBe(out);
  });

  it("does not call a stored yes lost when the progress mark throws", async () => {
    fetchMock.mockResolvedValue(json(200, { yes: true, sha: HEAD, at: 100, covers_look: false }));
    const client = seeded();
    client.setQueryData(aeProgressQueryKey("conv_a"), {
      ...progress(),
      asks: [{ checkpoints: null }],
    });
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await waitFor(() => expect(cachedList(client).items[0]!.merging).toBe(true));
    await act(async () => {
      await new Promise<void>((done) => {
        setTimeout(done, 20);
      });
    });
    expect(screen.queryByTestId("ae-merge-error")).toBeNull();
  });

  it.each([
    ["a refusal", () => fetchMock.mockResolvedValue(json(409, { error: { message: "Moved" } }))],
    ["a lost answer", () => fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))],
    ["a 5xx", () => fetchMock.mockResolvedValue(json(502, { error: { message: "Bad" } }))],
  ])("does not mark it merging after %s", async (_name, fail) => {
    fail();
    const client = seeded();
    fireEvent.click(screen.getByTestId("ae-merge-for-me-button"));
    await screen.findByTestId("ae-merge-error");
    expect(cachedList(client)).toEqual(list());
    expect(client.getQueryData(aeProgressQueryKey("conv_a"))).toEqual(progress());
  });
});
