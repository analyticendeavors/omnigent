import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as PlanModule from "@/lib/aeCompactPlan";
import type * as SplitModule from "@/lib/aeSplitLayout";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));
// The plan itself is covered in aeCompactPlan.test.ts; here the card only has to start it.
vi.mock("@/lib/aeCompactPlan", async (importOriginal) => {
  const real = await importOriginal<typeof PlanModule>();
  return { ...real, startAeCompactPlan: vi.fn(real.startAeCompactPlan) };
});
// The family read behind Switch account; the rows are the session list it would find.
const familyRows = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/lib/aeFamilyRead", () => ({
  aeReadFamilySessions: () => Promise.resolve(familyRows.rows),
  aeFamilyOf: () => [],
}));

// A phone's width opens the timeline as the full pane; the default is a desktop.
const viewport = vi.hoisted(() => ({ mobile: false, splitPane: false }));
vi.mock("@/hooks/useIsMobileViewport", () => ({ useIsMobileViewport: () => viewport.mobile }));
vi.mock("@/lib/aeSplitLayout", async (importOriginal) => ({
  ...(await importOriginal<typeof SplitModule>()),
  isAeSplitPane: () => viewport.splitPane,
}));

import { useAePublishDockQuestions } from "@/hooks/useAeActionDockItems";
import type { AnyBlock } from "@/lib/blocks";
import { authenticatedFetch } from "@/lib/identity";
import { dismissAeSwitchFamily, useAeSwitchFamilyRequest } from "@/lib/aeSwitchFamily";
import type { AePrCard } from "@/lib/aePrs";
import { ForkDialogContextProvider } from "@/shell/ForkDialogContext";
import { useChatStore } from "@/store/chatStore";
import { resetAeCompactPlans, startAeCompactPlan } from "@/lib/aeCompactPlan";
import { aeRevealDock } from "@/lib/aeDockReveal";
import { AE_ACCOUNT_FOLLOW_UP_DELAYS_MS } from "@/lib/aeClaudeAccount";
import { AeActionDock } from "./AeActionDock";
import { AeLookApprove } from "./aeProgress/AeLookApprove";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem, type AeWaitingList } from "@/lib/aeWaitingCards";
import {
  AE_PROGRESS_PLAN_SAMPLE,
  AE_PROGRESS_SAMPLE,
  aeKeptItemSample,
} from "./aeProgress/aeProgressSample";
import { aeProgressQueryKey } from "@/hooks/useAeProgress";
import { ComposerWorkspaceBar } from "./composer/ComposerControls";
import { ComposerPrLink } from "./composer/ComposerPrLink";

const realCompact = useChatStore.getState().compact;
const REPO = "analyticendeavors/omnigent-ae";
const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const url = (n: number) => `https://github.com/${REPO}/pull/${n}`;

function card(number: number, over: Partial<AePrCard> = {}): AePrCard {
  return {
    repo: REPO,
    number,
    url: url(number),
    title: `PR ${number}`,
    state: "open",
    draft: false,
    author: null,
    head_ref: `b-${number}`,
    base_ref: "main",
    head_sha: SHA,
    ci: { state: "passing", passing: 5, failing: 0, pending: 0, total: 5 },
    mergeable: { state: "clean", detail: "" },
    review: { state: "none", approvals: 0, changes_requested: 0, requested: [] },
    merge: {
      methods: ["squash", "merge"],
      default_method: "squash",
      recommended_method: "squash",
      recommended_reason: "Feature branch into main.",
      allowed: true,
      reason: null,
    },
    ...over,
  };
}

function said(text: string, itemId: string): AnyBlock {
  return {
    type: "text_done",
    ctx: { agent: null, depth: 0, turn: 1, timestamp: 0, responseId: "r1", itemId },
    fullText: text,
    hasCodeBlocks: false,
  } as AnyBlock;
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

type Question = Parameters<typeof useAePublishDockQuestions>[1][number];

function Questions({ pending }: { pending: Question[] }) {
  useAePublishDockQuestions("s1", pending, []);
  return null;
}

/** The message box's form submit: the dock is mounted inside that form. */
const composerSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());

/** No button the dock or its tray draws may submit that form. */
function expectNoSubmitButtons() {
  const buttons = [...screen.getByTestId("ae-action-dock").querySelectorAll("button")];
  expect(buttons.length).toBeGreaterThan(0);
  const submits = buttons.filter((button) => button.type === "submit");
  expect(submits.map((button) => button.dataset.testid ?? button.textContent)).toEqual([]);
}

/** Clicks it as a person would, and the message box stays unsent. */
function pressQuietly(element: HTMLElement) {
  composerSubmit.mockClear();
  fireEvent.click(element);
  expect(composerSubmit).not.toHaveBeenCalled();
}

function renderDock(texts: string[], pending: Question[] = [], labels?: Record<string, string>) {
  useChatStore.setState({
    conversationId: "s1",
    blocks: texts.map((text, i) => said(text, `m${i}`)),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tracked = texts.flatMap((text) => text.match(/https:\/\/\S+/g) ?? []);
  if (labels) qc.setQueryData(["session", "s1"], { labels });
  qc.setQueryData(["github-info", "s1"], {
    available: true,
    prs: tracked.map((u) => ({ url: u })),
  });
  const tree = (sessionId: string) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Questions pending={pending} />
        {/* Mounted where ChatPage mounts it: in the workspace bar, inside the form. */}
        <form onSubmit={composerSubmit} data-testid="form">
          <ComposerWorkspaceBar data-testid="composer-workspace-controls">
            <ComposerPrLink state="ready" prCount={7} prNumber={180} onOpen={() => {}} />
            <AeActionDock sessionId={sessionId} />
            <div className="ml-auto" data-testid="bar-right-cluster" />
          </ComposerWorkspaceBar>
          <div data-composer-card="" data-testid="composer-card">
            <textarea aria-label="Message" defaultValue="" />
          </div>
        </form>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree("s1"));
  // The same dock shown another chat, as a parent that keeps it mounted would.
  const showChat = (sessionId: string) => view.rerender(tree(sessionId));
  return { ...view, qc, showChat };
}

function serve(cards: Record<number, AePrCard>) {
  vi.mocked(authenticatedFetch).mockImplementation(
    (input: URL | RequestInfo, init?: RequestInit) => {
      const path = String(input);
      const match = /\/v1\/ae\/prs\/[^/]+\/[^/]+\/(\d+)(\/\w+)?/.exec(path);
      const n = Number(match?.[1]);
      if (match?.[2] === "/merge" && init?.method === "POST") {
        return json({
          merged: true,
          repo: REPO,
          number: n,
          method: "squash",
          sha: "f00",
          message: "",
          session: null,
        });
      }
      if (match?.[2] === "/ready" && init?.method === "POST") return json(card(n));
      if (match?.[2] === "/deploy") {
        return json({
          state: "waiting",
          running: "ae-v0.18.0.31",
          latest: "ae-v0.18.0.32",
          mid_turn: 2,
          hold_until: null,
          hold_by: null,
          merged_at: new Date(Date.now() - 4 * 60_000).toISOString(),
          error: null,
        });
      }
      return cards[n] ? json(cards[n]) : json({ error: { message: "nope" } }, 404);
    },
  );
}

function serveLive() {
  vi.mocked(authenticatedFetch).mockImplementation((input: URL | RequestInfo) => {
    const path = String(input);
    if (path.endsWith("/deploy")) {
      return json({
        state: "live",
        running: "ae-v0.18.0.42",
        latest: "ae-v0.18.0.42",
        mid_turn: 0,
        hold_until: null,
        hold_by: null,
        merged_at: new Date().toISOString(),
        error: null,
      });
    }
    return json(card(194, { state: "merged" }));
  });
}

/** Every request but the progress read, which the dock makes for any chat. */
const readsBesidesProgress = () => {
  const paths = vi.mocked(authenticatedFetch).mock.calls.map(([input]) => String(input));
  const progress = paths.filter((path) => path.endsWith("/progress"));
  expect(progress).toEqual(["/v1/ae/sessions/s1/progress"]);
  return paths.filter((path) => !progress.includes(path));
};

const question: Question = {
  elicitationId: "e1",
  message: "Approve?",
  askUserQuestion: { questions: [{ question: "Run the inotify fix now or park it?" }] },
};

beforeEach(() => {
  vi.mocked(authenticatedFetch).mockReset();
  window.localStorage.clear();
  viewport.mobile = false;
  viewport.splitPane = false;
});

afterEach(() => {
  cleanup();
  useChatStore.setState({
    conversationId: null,
    blocks: [],
    status: "idle",
    sessionStatus: "idle",
    compact: realCompact,
  });
});

describe("AeActionDock", () => {
  it("draws nothing when nothing waits", async () => {
    serve({ 7: card(7, { state: "closed" }) });
    const { container } = renderDock([`Opened ${url(7)}`]);
    await waitFor(() => expect(authenticatedFetch).toHaveBeenCalled());
    expect(container.querySelector("[data-testid=ae-action-dock]")).toBeNull();
  });

  it("collapsed: leads with the question and badges the merges", async () => {
    serve({ 180: card(180), 181: card(181) });
    renderDock([`Opened ${url(180)} and ${url(181)}`], [question]);
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("Run the inotify fix now or park it?");
    expect(within(lead).getByTestId("ae-dock-jump")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId("ae-dock-badge").textContent).toContain("2 to merge"),
    );
  });

  it("previews the pull request when its number is hovered or focused", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    const link = await screen.findByTestId("ae-dock-pr-link");
    expect(link).toHaveAttribute("href", url(180));
    expect(link).not.toHaveAttribute("title");
    fireEvent.focus(link);
    const preview = await screen.findByTestId("ae-pr-hover");
    expect(within(preview).getByText("PR 180")).toBeTruthy();
    // Above the bar, like the tray, so it never covers the composer.
    expect(preview.closest("[data-side]")).toHaveAttribute("data-side", "top");
  });

  it("renders inside the workspace bar, the caret after the bar's right cluster", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`], [question]);
    await screen.findByTestId("ae-dock-badge");
    const bar = screen.getByTestId("composer-workspace-controls");
    const dock = screen.getByTestId("ae-action-dock");
    expect(dock.parentElement).toBe(bar);
    expect(dock.className).toContain("contents");
    // The pop-up pauses the chat, so it has the track: the bar's caret is the timeline's.
    expect(screen.getByTestId("ae-timeline-caret").parentElement!.className).toContain(
      "order-last",
    );
    // The chips' icon-only rule keys on this marker (group-has in the bar).
    expect(bar.querySelector("[data-ae-dock-items]")).toBe(dock);
  });

  it("the PR chip has an icon-and-count label for while the dock shares the bar", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-dock-merge");
    const chip = screen.getByTestId("composer-pr-link");
    const label = chip.querySelector("span")!;
    expect(label.textContent).toBe("7 PRs");
    expect(label.className).toContain("group-has-[[data-ae-dock-items]]/composer-workspace:hidden");
    // The count is the chip's ::after, so the label never shows as "7 P…" or "#180".
    expect(chip.getAttribute("data-ae-count")).toBe("7");
    expect(chip.className).toContain(
      "group-has-[[data-ae-dock-items]]/composer-workspace:after:content-[attr(data-ae-count)]",
    );
  });

  it("leaves the bar as it is when nothing waits", async () => {
    serve({
      7: card(7, { ci: { state: "failing", passing: 1, failing: 1, pending: 0, total: 2 } }),
    });
    renderDock([`Opened ${url(7)}`]);
    await waitFor(() => expect(authenticatedFetch).toHaveBeenCalled());
    const bar = screen.getByTestId("composer-workspace-controls");
    expect(bar.querySelector("[data-ae-dock-items]")).toBeNull();
    expect([...bar.children].map((el) => el.getAttribute("data-testid"))).toEqual([
      "composer-pr-link",
      "bar-right-cluster",
    ]);
  });

  it("badges drop to icon and count before the lead's text truncates", async () => {
    const text = (el: Element) => el.hasAttribute("data-ae-lead-text");
    const scroll = vi
      .spyOn(HTMLElement.prototype, "scrollWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return text(this) ? 300 : 0;
      });
    const client = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return text(this) ? 120 : 0;
      });
    try {
      serve({ 180: card(180), 181: card(181) });
      renderDock([`Opened ${url(180)} and ${url(181)}`], [question]);
      await waitFor(() =>
        expect(screen.getByTestId("ae-dock-badge").hasAttribute("data-compact")).toBe(true),
      );
      const badge = screen.getByTestId("ae-dock-badge");
      const [label, count] = [...badge.querySelectorAll("span")];
      expect(label!.className).not.toContain("md:inline");
      expect(count!.className).not.toContain("md:hidden");
      expect(
        screen.getByTestId("ae-dock-lead").querySelector("[title]")!.getAttribute("title"),
      ).toBe("Run the inotify fix now or park it?");
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });

  it("Merge on the strip opens the list with the confirm in its line", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    const list = screen.getByTestId("ae-dock-list");
    expect(within(list).getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    // No progress record: the whole line is in the list and the row counts.
    expect(within(list).getByTestId("ae-dock-merge")).toHaveAttribute("aria-expanded", "true");
    expect(within(list).getByTestId("ae-dock-merge")).not.toHaveAttribute("aria-controls");
    expect(screen.getByTestId("ae-dock-row")).toHaveTextContent("1 waiting");
    expect(screen.getByTestId("ae-dock-caret").getAttribute("aria-expanded")).toBe("true");
    // Folding the confirm keeps the list open.
    fireEvent.click(within(list).getByTestId("ae-dock-merge"));
    expect(screen.queryByRole("group", { name: "Confirm merge" })).toBeNull();
    fireEvent.click(within(list).getByTestId("ae-dock-merge"));
    // Opened only for the confirm: Cancel returns to the strip.
    fireEvent.click(within(list).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(screen.getByTestId("ae-dock-merge")).toBeTruthy();
  });

  it("a live deploy alone is a green chip with no caret", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.localStorage.setItem(
        "ae-action-dock:deploys:s1",
        JSON.stringify([[`${REPO}#194`, Date.now()]]),
      );
      serveLive();
      renderDock([`Merged ${url(194)}`]);
      const chip = await screen.findByTestId("ae-dock-live");
      expect(chip.textContent).toContain("live in ae-v0.18.0.42");
      expect(screen.queryByTestId("ae-dock-caret")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a deploy seen waiting shows its live line when the merge is past the keep window", async () => {
    window.localStorage.setItem(
      "ae-action-dock:deploys:s1",
      JSON.stringify([[`${REPO}#194`, Date.now() - 3600_000]]),
    );
    serveLive();
    const live = vi.mocked(authenticatedFetch).getMockImplementation()!;
    const mergedAt = new Date(Date.now() - 5 * 3600_000).toISOString();
    vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
      String(input).endsWith("/deploy")
        ? live(input, init)
        : json(card(194, { state: "merged", merged_at: mergedAt })),
    );
    renderDock([`Merged ${url(194)}`]);
    const chip = await screen.findByTestId("ae-dock-live");
    expect(chip.textContent).toContain("live in ae-v0.18.0.42");
  });

  it("a badge opens the list and the caret closes it", async () => {
    serve({ 180: card(180) });
    renderDock([`See ${url(180)}`], [question]);
    const badge = await screen.findByTestId("ae-dock-badge");
    fireEvent.click(badge);
    const lines = screen.getAllByTestId("ae-dock-line");
    expect(lines.map((line) => line.dataset.kind)).toEqual(["question", "merge"]);
    expect(screen.getByTestId("ae-action-dock").textContent).toContain("2 waiting");
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(screen.getByTestId("ae-dock-lead")).toBeTruthy();
  });

  it("starts closed even with an open state saved by an older build, and Escape closes", async () => {
    window.localStorage.setItem("ae-action-dock:open:s1", "1");
    serve({ 180: card(180) });
    renderDock([`See ${url(180)}`], [question]);
    await screen.findByTestId("ae-dock-badge");
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  it("closing the tray with the caret drops the confirm; Merge on the strip opens it again", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    expect(screen.getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    fireEvent.click(screen.getByTestId("ae-dock-merge"));
    expect(screen.getByRole("group", { name: "Confirm merge" })).toBeTruthy();
  });

  it("merge asks first: the method choice, then Confirm posts the merge", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    const merge = await screen.findByTestId("ae-dock-merge");
    expect(screen.getByTestId("ae-dock-lead").textContent).toContain("ready to merge · 5/5 checks");
    fireEvent.click(merge);
    const confirm = screen.getByRole("group", { name: "Confirm merge" });
    expect(within(confirm).getByRole("radiogroup", { name: "Merge method" })).toBeTruthy();
    const posts = () =>
      vi.mocked(authenticatedFetch).mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts()).toHaveLength(0);
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Squash into main" }));
    });
    await waitFor(() => expect(posts()).toHaveLength(1));
    const [path, init] = posts()[0]!;
    expect(path).toBe(`/v1/ae/prs/${REPO}/180/merge`);
    expect(JSON.parse(String(init!.body))).toMatchObject({ sha: SHA, method: "squash" });
  });

  it("a refused merge that closes the confirm leaves its reason on screen", async () => {
    const running = card(180, {
      ci: { state: "pending", passing: 8, failing: 0, pending: 4, total: 12 },
      merge: { ...card(180).merge, allowed: false, reason: "CI is still running." },
    });
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    const message = "CI is still running: 8 of 12 checks passed, 4 to go.";
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ error: { code: "merge_blocked", message, card: running } }, 409),
    );
    const seen: unknown[] = [];
    const listen = (event: Event) => seen.push((event as CustomEvent).detail.content);
    window.addEventListener("omnigent:toast", listen);
    try {
      fireEvent.click(
        within(screen.getByTestId("ae-dock-confirm")).getByRole("button", { name: /into main/ }),
      );
      await waitFor(() => expect(screen.queryByTestId("ae-dock-confirm")).toBeNull());
      expect(seen).toEqual([`#180 was not merged. ${message} Press Merge again when they finish.`]);
    } finally {
      window.removeEventListener("omnigent:toast", listen);
    }
  });

  it.each([
    [
      "that carries a card still ready",
      { code: "merge_head_moved", message: "New commits arrived; look again, then merge." },
      true,
      "#180 was not merged. New commits arrived; look again, then merge.",
    ],
    [
      "without a card",
      { code: "merge_refused", message: "GitHub did not merge: try later." },
      false,
      "#180 was not merged. GitHub did not merge: try later. Look at the pull request, then press Merge again.",
    ],
  ])(
    "says a refusal %s in a toast once the confirm was closed",
    async (_name, error, ready, sentence) => {
      serve({ 180: card(180) });
      renderDock([`Opened ${url(180)}`]);
      fireEvent.click(await screen.findByTestId("ae-dock-merge"));
      let answer: (r: Response) => void = () => {};
      vi.mocked(authenticatedFetch).mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      );
      const seen: unknown[] = [];
      const listen = (event: Event) => seen.push((event as CustomEvent).detail.content);
      window.addEventListener("omnigent:toast", listen);
      try {
        const confirm = within(screen.getByTestId("ae-dock-confirm"));
        await act(async () => {
          fireEvent.click(confirm.getByRole("button", { name: /into main/ }));
        });
        fireEvent.keyDown(screen.getByTestId("ae-dock-confirm"), { key: "Escape" });
        await waitFor(() => expect(screen.queryByTestId("ae-dock-confirm")).toBeNull());
        const fresh = ready ? { card: card(180, { head_sha: "f".repeat(40) }) } : {};
        answer(await json({ error: { ...error, ...fresh } }, 409));
        await waitFor(() => expect(seen).toEqual([sentence]));
      } finally {
        window.removeEventListener("omnigent:toast", listen);
      }
    },
  );

  it.each([
    ["a look card that offers no yes watches nothing, so the dock polls on", false, 95_000],
    ["a look card that offers the yes polls the pull request itself", true, 95_000],
    ["a look card that offers the yes keeps the pace of an Update branch", true, 9_000],
  ])("%s", async (_name, offers, span) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serve({ 180: card(180) });
      const rest = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
        String(input).startsWith("/v1/ae/git-mode")
          ? json({ mode: "ask", ask_reason: "mode", owner_yes: false, head: SHA })
          : rest(input, init),
      );
      const { qc } = renderDock([`Opened ${url(180)}`]);
      await screen.findByTestId("ae-dock-merge");
      if (span < 30_000)
        qc.setQueryData(["ae-pr-branch-update", REPO, 180], { sha: SHA, started: Date.now() });
      render(
        <QueryClientProvider client={qc}>
          <AeLookApprove
            cardId="card1"
            binding={{ repo: REPO, number: 180, sha: SHA, title: null }}
            sessionId="s1"
            pictures={offers}
          />
        </QueryClientProvider>,
      );
      if (offers) await screen.findByTestId("ae-q-look-merge");
      else await screen.findByTestId("ae-q-look-approve");
      await act(() => vi.advanceTimersByTimeAsync(100));
      const reads = () =>
        vi
          .mocked(authenticatedFetch)
          .mock.calls.filter(([path]) => /\/prs\/.+\/180(\?|$)/.test(String(path))).length;
      const before = reads();
      await act(() => vi.advanceTimersByTimeAsync(span));
      expect(reads() - before).toBeGreaterThanOrEqual(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a draft shows with Mark ready, which turns it into the Merge line", async () => {
    serve({
      180: card(180, {
        draft: true,
        mergeable: { state: "draft", detail: "" },
        merge: { ...card(180).merge, allowed: false },
      }),
    });
    renderDock([`Opened ${url(180)}`]);
    const ready = await screen.findByTestId("ae-dock-ready");
    expect(screen.getByTestId("ae-dock-lead").textContent).toContain("draft · 5/5 checks");
    expect(screen.queryByTestId("ae-dock-merge")).toBeNull();
    await act(async () => {
      fireEvent.click(ready);
    });
    const posts = vi
      .mocked(authenticatedFetch)
      .mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts.map(([path]) => path)).toEqual([`/v1/ae/prs/${REPO}/180/ready`]);
    await screen.findByTestId("ae-dock-merge");
    expect(screen.queryByTestId("ae-dock-ready")).toBeNull();
  });

  it("a draft leaves the strip while its chat works, and comes back when it stops", async () => {
    serve({ 180: card(180, { draft: true, mergeable: { state: "draft", detail: "" } }) });
    renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-dock-ready");
    // "waiting" is a turn parked on its helpers.
    for (const sessionStatus of ["running", "waiting"] as const) {
      act(() => useChatStore.setState({ sessionStatus }));
      expect(screen.queryByTestId("ae-dock-ready")).toBeNull();
      act(() => useChatStore.setState({ sessionStatus: "idle" }));
      expect(screen.getByTestId("ae-dock-ready")).toBeInTheDocument();
    }
  });

  it("an open pull request still running checks shows its state, then turns into Merge", async () => {
    serve({
      180: card(180, { ci: { state: "pending", passing: 11, failing: 0, pending: 1, total: 12 } }),
    });
    const { qc } = renderDock([`Opened ${url(180)}`]);
    await waitFor(() =>
      expect(screen.getByTestId("ae-dock-lead").textContent).toContain("checks 11/12"),
    );
    // No button names the state, so a phone keeps the word.
    const word = screen.getByTestId("ae-dock-lead").querySelector("[data-ae-lead-text]");
    expect(word).not.toHaveClass("hidden");
    expect(screen.queryByTestId("ae-dock-merge")).toBeNull();
    expect(screen.queryByTestId("ae-dock-update")).toBeNull();
    serve({ 180: card(180) });
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["ae-pr", REPO, 180] });
    });
    await screen.findByTestId("ae-dock-merge");
  });

  it("a pull request behind main offers Update branch, which posts the head it saw", async () => {
    serve({
      180: card(180, {
        mergeable: { state: "behind", detail: "" },
        update_branch: { allowed: true, reason: null },
        merge: { ...card(180).merge, allowed: false },
      }),
    });
    renderDock([`Opened ${url(180)}`]);
    const update = await screen.findByTestId("ae-dock-update");
    expect(screen.getByTestId("ae-dock-lead").textContent).toContain("behind main");
    vi.mocked(authenticatedFetch).mockImplementationOnce(() =>
      json({ accepted: true, message: "", head_sha: SHA }),
    );
    await act(async () => {
      fireEvent.click(update);
    });
    const posts = vi
      .mocked(authenticatedFetch)
      .mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts.map(([path]) => path)).toEqual([`/v1/ae/prs/${REPO}/180/update-branch`]);
    expect(JSON.parse(String(posts[0]![1]!.body))).toEqual({ sha: SHA });
    await waitFor(() => expect(update.textContent).toBe("Updating…"));
    expect(update).toBeDisabled();
  });

  it("an update entry left from an older head does not hold the dock's Confirm", async () => {
    serve({ 180: card(180) });
    const { qc } = renderDock([`Opened ${url(180)}`]);
    qc.setQueryData(["ae-pr-branch-update", REPO, 180], { sha: "old-head", started: Date.now() });
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    const confirm = await screen.findByTestId("ae-dock-confirm");
    expect(within(confirm).getByRole("button", { name: "Squash into main" })).not.toBeDisabled();
  });

  it("draws the dock's merge confirm on the same card background as the other cards", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    const confirm = await screen.findByTestId("ae-dock-confirm");
    expect(confirm.className).toContain("bg-background");
    expect(confirm.className).toContain("border-border");
    expect(confirm.className).toContain("rounded-xl");
  });

  it("a failed Mark ready says so on the button", async () => {
    serve({ 180: card(180, { draft: true, mergeable: { state: "draft", detail: "" } }) });
    renderDock([`Opened ${url(180)}`]);
    const ready = await screen.findByTestId("ae-dock-ready");
    vi.mocked(authenticatedFetch).mockImplementationOnce(() =>
      json({ error: { message: "head moved" } }, 409),
    );
    await act(async () => {
      fireEvent.click(ready);
    });
    await waitFor(() => expect(ready.textContent).toBe("Failed, retry"));
    expect(ready.getAttribute("aria-label")).toContain("Could not mark #180 ready");
  });

  it("a confirm opened from a list line gives the list half the screen until Cancel", async () => {
    serve({ 180: card(180) });
    renderDock([`See ${url(180)}`], [question]);
    fireEvent.click(await screen.findByTestId("ae-dock-badge"));
    const list = screen.getByTestId("ae-dock-list");
    expect(list.className).toContain("max-h-[120px]");
    fireEvent.click(within(list).getByTestId("ae-dock-merge"));
    expect(within(list).getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    expect(list.className).not.toContain("max-h-[120px]");
    expect(list.className).toContain("max-h-[50vh]");
    expect(list.className).toContain("overflow-y-auto");
    fireEvent.click(within(list).getByRole("button", { name: "Cancel" }));
    expect(within(list).queryByRole("group", { name: "Confirm merge" })).toBeNull();
    expect(list.className).toContain("max-h-[120px]");
  });

  it("Cancel closes the confirm without merging", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Confirm merge" })).toBeNull();
  });

  it("keeps asking about a deploy it saw waiting when the merge is past the keep window", async () => {
    const mergedAt = new Date(Date.now() - 5 * 3600_000).toISOString();
    serve({ 179: card(179, { state: "merged", merged_at: mergedAt }) });
    window.localStorage.setItem(
      "ae-action-dock:deploys:s1",
      JSON.stringify([[`${REPO}#179`, Date.now() - 3600_000]]),
    );
    renderDock([`Merged ${url(179)}`]);
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("deploy waits on 2 busy sessions");
  });

  it("asks nothing about the deploy of a merge past the keep window it never saw waiting", async () => {
    const mergedAt = new Date(Date.now() - 5 * 3600_000).toISOString();
    serve({ 179: card(179, { state: "merged", merged_at: mergedAt }) });
    renderDock([`Merged ${url(179)}`]);
    await waitFor(() => expect(readsBesidesProgress()).toEqual([`/v1/ae/prs/${REPO}/179`]));
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
  });

  it("a merged omnigent-ae pull request first seen waiting shows its deploy line", async () => {
    serve({ 179: card(179, { state: "merged" }) });
    renderDock([`Merged ${url(179)}`]);
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("#179");
    expect(lead.textContent).toContain("merged 4m ago · deploy waits on 2 busy sessions");
    expect(within(lead).getByRole("link", { name: "Admin Center" })).toBeTruthy();
    fireEvent.click(within(lead).getByTestId("ae-dock-dismiss"));
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
  });

  it("hides a question while its card is on screen, and keeps the merges", async () => {
    // Every observed element reports itself visible at once.
    class VisibleObserver {
      callback: (entries: Partial<IntersectionObserverEntry>[]) => void;
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true }]);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", VisibleObserver);
    const feedCard = document.createElement("article");
    feedCard.setAttribute("data-ae-question", question.elicitationId);
    document.body.appendChild(feedCard);
    try {
      serve({ 180: card(180) });
      renderDock([`Opened ${url(180)}`], [question]);
      const lead = await screen.findByTestId("ae-dock-lead");
      await waitFor(() => expect(within(lead).getByTestId("ae-dock-merge")).toBeTruthy());
      expect(screen.queryByTestId("ae-dock-jump")).toBeNull();
    } finally {
      feedCard.remove();
      vi.unstubAllGlobals();
    }
  });

  it("a confirm whose item leaves the dock closes, with the tray opened for it", async () => {
    serve({ 180: card(180), 181: card(181) });
    const { qc } = renderDock([`Opened ${url(180)} and ${url(181)}`]);
    await waitFor(() => expect(screen.getByTestId("ae-dock-lead").textContent).toContain("#180"));
    fireEvent.click(within(screen.getByTestId("ae-dock-lead")).getByTestId("ae-dock-merge"));
    expect(screen.getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    // Merged from its own card in the feed, so the dock's item goes.
    const [query] = qc.getQueryCache().findAll({
      predicate: (q) => q.queryKey[0] === "ae-pr" && q.queryKey[2] === 180,
    });
    act(() => qc.setQueryData(query.queryKey, card(180, { state: "merged" })));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Confirm merge" })).toBeNull());
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(screen.getByTestId("ae-dock-lead").textContent).toContain("#181");
  });

  it("offers Merge for a tracked pull request the loaded chat never links", async () => {
    serve({ 180: card(180) });
    useChatStore.setState({ conversationId: "s1", blocks: [said("Builders are running.", "m0")] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["github-info", "s1"], { available: true, prs: [{ url: url(180) }] });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AeActionDock sessionId="s1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findByTestId("ae-dock-lead")).textContent).toContain("#180");
    expect(screen.getByTestId("ae-dock-merge")).toBeTruthy();
  });

  it("offers nothing for a pull request the session does not track", async () => {
    serve({ 180: card(180) });
    useChatStore.setState({ conversationId: "s1", blocks: [said(`See ${url(180)}`, "m0")] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["github-info", "s1"], { available: true, prs: [{ url: url(5) }] });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AeActionDock sessionId="s1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });
    });
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
    // Only the tracked one is read; the quoted link never is.
    expect(readsBesidesProgress()).toEqual([`/v1/ae/prs/${REPO}/5`]);
  });

  it("lists a pull request linked twice with different casing once", async () => {
    serve({ 180: card(180) });
    const upper = url(180).replace("analyticendeavors", "AnalyticEndeavors");
    renderDock([`See ${url(180)} and ${upper}`]);
    await screen.findByTestId("ae-dock-merge");
    expect(screen.getAllByTestId("ae-dock-merge")).toHaveLength(1);
    expect(screen.getByTestId("ae-dock-lead").textContent).not.toContain("more");
  });
});

// ── the usage gate ─────────────────────────────────────────────────────

const RESETS = new Date(Date.now() + 2 * 86_400_000).toISOString();

function limitsAnswer(used: number, harness: "claude" | "codex" = "claude", resets = RESETS) {
  return {
    now: new Date().toISOString(),
    harnesses: {
      [harness]: {
        harness,
        source: "statusline",
        observed_at: new Date().toISOString(),
        plan: null,
        note: null,
        account: null,
        account_label: "AE Default",
        windows: [
          {
            id: "five_hour",
            label: "5-hour limit",
            used_percent: 20,
            resets_at: RESETS,
            window_minutes: 300,
          },
          {
            id: "seven_day",
            label: "Weekly",
            used_percent: used,
            resets_at: resets,
            window_minutes: 10080,
          },
        ],
      },
    },
  };
}

const TWO_LOGINS = [
  { family: "claude-oauth-active", source: "AE Default", env_var: "" },
  { family: "claude-oauth", source: "Personal", env_var: "personal" },
];
const THREE_LOGINS = [...TWO_LOGINS, { family: "claude-oauth", source: "Shared", env_var: "team" }];

function serveLimits(answer: () => unknown, logins: unknown[] = TWO_LOGINS) {
  vi.mocked(authenticatedFetch).mockImplementation(
    (input: URL | RequestInfo, init?: RequestInit) => {
      const path = String(input);
      if (init?.method === "PUT" && path.endsWith("/claude-account")) {
        return json({ account: JSON.parse(String(init.body)).account, relaunched: true });
      }
      if (path.startsWith("/v1/ae/limits")) return json(answer());
      if (path.includes("/credentials/detected")) return json({ credentials: logins });
      return json({ error: { message: "nope" } }, 404);
    },
  );
}

function Asked() {
  const ask = useAeSwitchFamilyRequest();
  return (
    <span data-testid="ask">{ask ? `${ask.sessionId}|${ask.account}|${ask.childCount}` : ""}</span>
  );
}

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderLimitDock({
  harness = "claude-native",
  canFork = true,
  disabledReason,
  noModelMenu = false,
  onSwitchModel = vi.fn(),
  openForkDialog = vi.fn(),
  labels = {},
}: {
  labels?: Record<string, string>;
  harness?: string;
  canFork?: boolean;
  disabledReason?: string;
  noModelMenu?: boolean;
  onSwitchModel?: () => void;
  openForkDialog?: () => void;
} = {}) {
  useChatStore.setState({ conversationId: "s1", blocks: [], sessionHarness: harness });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["session", "s1"], { id: "s1", hostId: "h1", labels });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/c/s1"]}>
        <ForkDialogContextProvider
          value={{ currentSessionId: "s1", canFork, disabledReason, openForkDialog }}
        >
          <Where />
          <Asked />
          <form onSubmit={composerSubmit}>
            <ComposerWorkspaceBar data-testid="composer-workspace-controls">
              <AeActionDock
                sessionId="s1"
                onSwitchModel={noModelMenu ? undefined : onSwitchModel}
              />
            </ComposerWorkspaceBar>
          </form>
        </ForkDialogContextProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onSwitchModel, openForkDialog, qc };
}

describe("the dock inside the composer's form, with no progress record", () => {
  it("the strip, the list and its inline confirm never submit the message box", async () => {
    serve({
      180: card(180),
      181: card(181, { draft: true }),
      182: card(182, {
        merge: { ...card(182).merge, allowed: false, reason: "Behind main" },
        update_branch: { allowed: true, reason: null },
      }),
    });
    renderDock([`Opened ${url(180)} ${url(181)} ${url(182)}`], [question]);
    await screen.findAllByTestId("ae-dock-badge");
    expectNoSubmitButtons();
    pressQuietly(screen.getByTestId("ae-dock-caret"));
    await screen.findByTestId("ae-dock-ready");
    await screen.findByTestId("ae-dock-update");
    expectNoSubmitButtons();
    pressQuietly(screen.getByTestId("ae-dock-ready"));
    pressQuietly(screen.getByTestId("ae-dock-update"));
    pressQuietly(screen.getByTestId("ae-dock-jump"));
    if (!screen.queryByTestId("ae-dock-list")) pressQuietly(screen.getByTestId("ae-dock-caret"));
    pressQuietly(screen.getByTestId("ae-dock-merge"));
    const confirm = within(screen.getByTestId("ae-dock-confirm"));
    expectNoSubmitButtons();
    for (const method of confirm.queryAllByRole("radio")) pressQuietly(method);
    pressQuietly(confirm.getByRole("button", { name: "Cancel" }));
  });

  it("a merge item on the closed strip does not submit the message box", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    const merge = await screen.findByTestId("ae-dock-merge");
    expectNoSubmitButtons();
    pressQuietly(merge);
    expect(screen.getByTestId("ae-dock-confirm")).toBeTruthy();
    expectNoSubmitButtons();
    pressQuietly(
      within(screen.getByTestId("ae-dock-confirm")).getByRole("button", { name: /into main/ }),
    );
  });
});

describe("AeActionDock usage gate", () => {
  afterEach(() => {
    useChatStore.setState({ sessionHarness: null });
    familyRows.rows = [];
  });

  it("the limit notice's buttons never submit the message box", async () => {
    serveLimits(() => limitsAnswer(95), THREE_LOGINS);
    const { onSwitchModel, openForkDialog } = renderLimitDock();
    const account = await screen.findByTestId("ae-dock-limit-account");
    expectNoSubmitButtons();
    pressQuietly(screen.getByTestId("ae-dock-limit-model"));
    pressQuietly(screen.getByTestId("ae-dock-limit-copy"));
    expect(onSwitchModel).toHaveBeenCalled();
    expect(openForkDialog).toHaveBeenCalled();
    pressQuietly(account);
    expectNoSubmitButtons();
    pressQuietly(screen.getByTestId("ae-dock-limit-new"));
    expect(screen.getByTestId("where").textContent).toBe("/");
  });

  it("leads with the limit and its three buttons", async () => {
    serveLimits(() => limitsAnswer(92));
    renderLimitDock();
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("AE Default is at 92% of its weekly limit, resets");
    expect(within(lead).getByTestId("ae-dock-limit-model")).toBeTruthy();
    expect(await within(lead).findByTestId("ae-dock-limit-account")).toBeTruthy();
    expect(within(lead).getByTestId("ae-dock-limit-copy")).toBeTruthy();
    expect(within(lead).getByTestId("ae-dock-limit-new")).toBeTruthy();
    expect(within(lead).getByTestId("ae-dock-dismiss")).toBeTruthy();
  });

  it("draws nothing below 90 percent", async () => {
    serveLimits(() => limitsAnswer(89));
    renderLimitDock();
    await waitFor(() => expect(authenticatedFetch).toHaveBeenCalled());
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
  });

  it("each button calls its handler", async () => {
    serveLimits(() => limitsAnswer(95));
    const { onSwitchModel, openForkDialog } = renderLimitDock();
    fireEvent.click(await screen.findByTestId("ae-dock-limit-model"));
    expect(onSwitchModel).toHaveBeenCalledTimes(1);
    // The primary button moves this chat in place; the fork dialog is the second action.
    fireEvent.click(await screen.findByTestId("ae-dock-limit-account"));
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/v1/ae/sessions/s1/claude-account",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ account: "personal" }) }),
      ),
    );
    expect(openForkDialog).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId("ae-dock-limit-copy"));
    expect(openForkDialog).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("where").textContent).toBe("/c/s1");
    fireEvent.click(screen.getByTestId("ae-dock-limit-new"));
    expect(screen.getByTestId("where").textContent).toBe("/");
  });

  it("asks about the child chats instead of switching when the chat has some", async () => {
    familyRows.rows = [
      { id: "kid", object: "conversation", labels: { "ae.orch": "s1" } },
      { id: "grandkid", object: "conversation", labels: { "ae.orch": "kid" } },
    ];
    serveLimits(() => limitsAnswer(95));
    renderLimitDock();
    fireEvent.click(await screen.findByTestId("ae-dock-limit-account"));
    await waitFor(() => expect(screen.getByTestId("ask").textContent).toBe("s1|personal|2"));
    expect(authenticatedFetch).not.toHaveBeenCalledWith(
      "/v1/ae/sessions/s1/claude-account",
      expect.anything(),
    );
    act(() => dismissAeSwitchFamily());
  });

  it("switches at once when the chat has no children", async () => {
    familyRows.rows = [
      {
        id: "fork",
        object: "conversation",
        labels: { "ae.orch": "s1", "omnigent.fork.source_id": "s1" },
      },
    ];
    serveLimits(() => limitsAnswer(95));
    renderLimitDock();
    fireEvent.click(await screen.findByTestId("ae-dock-limit-account"));
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/v1/ae/sessions/s1/claude-account",
        expect.objectContaining({ body: JSON.stringify({ account: "personal" }) }),
      ),
    );
    expect(screen.getByTestId("ask").textContent).toBe("");
  });

  it("offers the login other than the one the chat runs on, not other than a stored pick", async () => {
    // Move all stored the default on a chat that was not running; its terminal is still on Personal.
    serveLimits(() => limitsAnswer(95));
    renderLimitDock({
      labels: { "omnigent.claude_native.account": "", "ae.claude_account": "personal" },
    });
    fireEvent.click(await screen.findByTestId("ae-dock-limit-account"));
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/v1/ae/sessions/s1/claude-account",
        expect.objectContaining({ body: JSON.stringify({ account: "" }) }),
      ),
    );
  });

  it("a switch that went through re-reads this chat's Usage on the follow-up schedule", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serveLimits(() => limitsAnswer(95));
      const { qc } = renderLimitDock();
      const invalidate = vi.spyOn(qc, "invalidateQueries");
      const reads = () =>
        invalidate.mock.calls.filter(([a]: unknown[]) => {
          const key = (a as { queryKey?: unknown[] }).queryKey;
          return key?.[0] === "ae-limits" && key?.[1] === "s1";
        }).length;
      fireEvent.click(await screen.findByTestId("ae-dock-limit-account"));
      await waitFor(() => expect(reads()).toBe(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          AE_ACCOUNT_FOLLOW_UP_DELAYS_MS[AE_ACCOUNT_FOLLOW_UP_DELAYS_MS.length - 1],
        );
      });
      expect(reads()).toBe(1 + AE_ACCOUNT_FOLLOW_UP_DELAYS_MS.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens a menu of logins when more than one other login exists", async () => {
    serveLimits(() => limitsAnswer(95), THREE_LOGINS);
    renderLimitDock();
    const button = await screen.findByTestId("ae-dock-limit-account");
    expect(authenticatedFetch).not.toHaveBeenCalledWith(
      "/v1/ae/sessions/s1/claude-account",
      expect.anything(),
    );
    fireEvent.pointerDown(button, { button: 0, pointerType: "mouse" });
    fireEvent.click(await screen.findByTestId("ae-dock-limit-account-team"));
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/v1/ae/sessions/s1/claude-account",
        expect.objectContaining({ body: JSON.stringify({ account: "team" }) }),
      ),
    );
  });

  it("hides Switch account with no other login", async () => {
    serveLimits(() => limitsAnswer(95), [TWO_LOGINS[0]]);
    renderLimitDock();
    await screen.findByTestId("ae-dock-limit-new");
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        expect.stringContaining("/credentials/detected"),
      ),
    );
    expect(screen.queryByTestId("ae-dock-limit-account")).toBeNull();
  });

  it("hides Switch account on Codex", async () => {
    serveLimits(() => limitsAnswer(95, "codex"));
    renderLimitDock({ harness: "codex-native" });
    expect(await screen.findByTestId("ae-dock-limit-new")).toBeTruthy();
    expect(screen.getByTestId("ae-dock-lead").textContent).toContain("95% of its weekly limit");
    expect(screen.queryByTestId("ae-dock-limit-account")).toBeNull();
  });

  for (const [why, opts] of [
    ["cannot be forked", { canFork: false }],
    ["has a fork restriction", { disabledReason: "Forking is off for this session." }],
  ] as const) {
    it(`hides Copy to another login when the session ${why}`, async () => {
      serveLimits(() => limitsAnswer(95));
      renderLimitDock(opts);
      await screen.findByTestId("ae-dock-limit-new");
      await waitFor(() =>
        expect(authenticatedFetch).toHaveBeenCalledWith(
          expect.stringContaining("/credentials/detected"),
        ),
      );
      expect(screen.getByTestId("ae-dock-limit-account")).toBeTruthy();
      expect(screen.queryByTestId("ae-dock-limit-copy")).toBeNull();
    });
  }

  it("Switch model is absent without a model menu to open", async () => {
    serveLimits(() => limitsAnswer(95));
    renderLimitDock({ noModelMenu: true });
    await screen.findByTestId("ae-dock-limit-new");
    expect(screen.queryByTestId("ae-dock-limit-model")).toBeNull();
  });

  it("a dismissal holds across a remount until the window resets", async () => {
    let resets = RESETS;
    serveLimits(() => limitsAnswer(93, "claude", resets));
    renderLimitDock();
    fireEvent.click(await screen.findByTestId("ae-dock-dismiss"));
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
    cleanup();
    renderLimitDock();
    const limitReads = () =>
      vi
        .mocked(authenticatedFetch)
        .mock.calls.filter(([path]) => String(path).startsWith("/v1/ae/limits")).length;
    await waitFor(() => expect(limitReads()).toBe(2));
    await act(async () => {});
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
    cleanup();
    resets = new Date(Date.now() + 9 * 86_400_000).toISOString();
    renderLimitDock();
    expect(await screen.findByTestId("ae-dock-limit-new")).toBeTruthy();
  });
});

describe("AeActionDock child prompts", () => {
  const ask = {
    type: "elicitation",
    ctx: { agent: null, depth: 0, turn: 1, timestamp: 0, responseId: "r1", itemId: "i1" },
    elicitationId: "fam1",
    targetSessionId: "conv_child",
    familyChild: { title: "Halcyon Orbital" },
    message: "Keep it?",
    phase: "tool_call",
    policyName: "",
    contentPreview: "",
    requestedSchema: {},
    status: "pending",
    response: null,
    askUserQuestion: {
      questions: [
        {
          question: "Keep the Fuel Cost measure?",
          header: "Measure",
          multiSelect: false,
          options: [{ label: "Keep it" }, { label: "Drop it" }],
        },
      ],
    },
  } as unknown as AnyBlock;
  const permission = {
    ...(ask as object),
    elicitationId: "fam2",
    targetSessionId: "conv_other",
    familyChild: { title: "Brightwater" },
    message: "Allow Bash: pbi-tools deploy ./model?",
    askUserQuestion: null,
  } as unknown as AnyBlock;

  function renderChildDock(blocks: AnyBlock[]) {
    useChatStore.setState({ conversationId: "s1", blocks });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["github-info", "s1"], { available: true, prs: [] });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <form onSubmit={composerSubmit}>
            <ComposerWorkspaceBar data-testid="composer-workspace-controls">
              <AeActionDock sessionId="s1" />
            </ComposerWorkspaceBar>
          </form>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("a child's cards never submit the message box, and still answer", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json({ queued: false }, 202));
    renderChildDock([permission]);
    pressQuietly(await screen.findByTestId("ae-dock-child-answer"));
    const prompt = await screen.findByTestId("ae-dock-child-prompt");
    // The shared card's own buttons are untyped: the dock's guard covers them.
    pressQuietly(within(prompt).getByRole("button", { name: /approve/i }));
    await waitFor(() =>
      expect(
        vi
          .mocked(authenticatedFetch)
          .mock.calls.some(([path]) => String(path).includes("/elicitations/fam2/resolve")),
      ).toBe(true),
    );
  });

  it("a child's question: choices still tick, and Enter in a field sends nothing", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json({ queued: false }, 202));
    renderChildDock([ask]);
    pressQuietly(await screen.findByTestId("ae-dock-child-answer"));
    const prompt = await screen.findByTestId("ae-dock-child-prompt");
    const choice = within(prompt).getAllByRole("radio")[0] as HTMLInputElement;
    pressQuietly(choice);
    expect(choice.checked).toBe(true);
    // fireEvent answers false once the default action is cancelled.
    expect(fireEvent.keyDown(choice, { key: "Enter" })).toBe(false);
    const link = within(prompt).getByTestId("ae-dock-child-open");
    // A link and a text area keep their own Enter.
    expect(fireEvent.keyDown(link, { key: "Enter" })).toBe(true);
    expect(
      fireEvent.keyDown(within(prompt).getByTestId("ask-user-question-custom-input"), {
        key: "Enter",
      }),
    ).toBe(true);
    for (const button of within(prompt).getAllByRole("button")) {
      if (!(button as HTMLButtonElement).disabled && button.isConnected) pressQuietly(button);
    }
  });

  it("leads with the child's title and question, and badges nothing else", async () => {
    renderChildDock([ask]);
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("Halcyon Orbital: Keep the Fuel Cost measure?");
    expect(screen.queryByTestId("ae-dock-jump")).toBeNull();
  });

  it("opens the tray when the rail asks to reveal the child prompts", async () => {
    renderChildDock([ask]);
    await screen.findByTestId("ae-dock-lead");
    expect(screen.queryByTestId("ae-dock-child-prompt")).toBeNull();
    act(() => aeRevealDock("childPrompt"));
    expect(await screen.findByTestId("ae-dock-child-prompt")).toBeTruthy();
  });

  it("scrolls the tray to the child the rail names, not the first waiting one", async () => {
    // jsdom has no layout: give each line a top of 100 per position.
    const top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        return this.parentElement ? [...this.parentElement.children].indexOf(this) * 100 : 0;
      },
    });
    try {
      renderChildDock([ask, permission]);
      await screen.findByTestId("ae-dock-lead");
      act(() => aeRevealDock("childPrompt", "conv_other"));
      const list = await screen.findByTestId("ae-dock-list");
      await waitFor(() => expect(list.scrollTop).toBe(100));
      act(() => aeRevealDock("childPrompt", "conv_child"));
      await waitFor(() => expect(list.scrollTop).toBe(0));
    } finally {
      if (top) Object.defineProperty(HTMLElement.prototype, "offsetTop", top);
      else delete (HTMLElement.prototype as { offsetTop?: number }).offsetTop;
    }
  });

  it("opens a tray with each prompt's real card, the child's title and an open link", async () => {
    renderChildDock([ask, permission]);
    fireEvent.click(await screen.findByTestId("ae-dock-caret"));
    const cards = await screen.findAllByTestId("ae-dock-child-prompt");
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain("Halcyon Orbital");
    expect(cards[0]!.textContent).toContain("Keep the Fuel Cost measure?");
    expect(within(cards[0]!).getByText("Keep it")).toBeTruthy();
    expect(cards[1]!.textContent).toContain("Brightwater");
    expect(cards[1]!.textContent).toContain("pbi-tools deploy");
    expect(within(cards[1]!).getAllByRole("button").length).toBeGreaterThan(0);
    const links = screen.getAllByTestId("ae-dock-child-open");
    expect(links[0]!.getAttribute("href")).toBe("/c/conv_child");
    expect(links[1]!.getAttribute("href")).toBe("/c/conv_other");
    // A tall prompt scrolls inside the tray, which gets up to half the screen.
    expect(screen.getByTestId("ae-dock-list").className).toContain("max-h-[50vh]");
  });

  it("the strip's Answer opens the tray", async () => {
    renderChildDock([ask]);
    fireEvent.click(await screen.findByTestId("ae-dock-child-answer"));
    expect(await screen.findByTestId("ae-dock-child-prompt")).toBeTruthy();
  });

  it("answers in the child, not in this chat, and the line leaves the dock", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json({ queued: false }, 202));
    renderChildDock([ask]);
    fireEvent.click(await screen.findByTestId("ae-dock-child-answer"));
    const prompt = await screen.findByTestId("ae-dock-child-prompt");
    // One question, one tap: the pop-up ignores taps for 500 ms after it mounts, then a tap sends.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    });
    fireEvent.click(within(prompt).getByText("Keep it"));
    await waitFor(() =>
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/v1/sessions/conv_child/elicitations/fam1/resolve",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    const call = vi
      .mocked(authenticatedFetch)
      .mock.calls.find(([path]) => String(path).includes("/resolve"))!;
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      action: "accept",
      content: { "Keep the Fuel Cost measure?": "Keep it" },
      _meta: { source: "card" },
    });
    await waitFor(() => expect(screen.queryByTestId("ae-action-dock")).toBeNull());
  });
  it("renders an MCP server's confirmation as one button per choice and answers in the child", async () => {
    const field = "Confirm the operation";
    const mcp = {
      ...(ask as object),
      elicitationId: "mcp1",
      targetSessionId: "conv_pbi",
      familyChild: { title: "Halcyon Orbital" },
      message: "powerbi-modeling-sp asks: Delete table Sales?",
      policyName: "claude_native_permission",
      askUserQuestion: null,
      requestedSchema: {
        type: "object",
        properties: {
          [field]: {
            type: "string",
            enum: ["Yes", "No"],
            enumNames: ["Continue the operation", "Decline the operation"],
          },
        },
        required: [field],
      },
    } as unknown as AnyBlock;
    vi.mocked(authenticatedFetch).mockImplementation(() => json({ queued: false }, 202));
    renderChildDock([mcp]);
    fireEvent.click(await screen.findByTestId("ae-dock-child-answer"));
    const prompt = await screen.findByTestId("ae-dock-child-prompt");
    expect(prompt.textContent).toContain("powerbi-modeling-sp asks");
    expect(within(prompt).getByRole("button", { name: "Decline the operation" })).toBeTruthy();
    expect(within(prompt).queryByRole("combobox")).toBeNull();
    fireEvent.click(within(prompt).getByRole("button", { name: "Continue the operation" }));
    await waitFor(() => {
      const call = vi
        .mocked(authenticatedFetch)
        .mock.calls.find(([path]) => String(path).includes("/resolve"))!;
      expect(call[0]).toBe("/v1/sessions/conv_pbi/elicitations/mcp1/resolve");
      expect(JSON.parse(String(call[1]?.body))).toEqual({
        action: "accept",
        content: { [field]: "Yes" },
        _meta: { source: "card" },
      });
    });
  });
});

describe("the Compact card", () => {
  const SUGGEST = {
    "ae.handoff": "suggest",
    "ae.handoff_at": "370000",
    "ae.status": "working",
    "omnigent.wrapper": "claude-code-native-ui",
  };
  const snoozeCalls = () =>
    vi.mocked(authenticatedFetch).mock.calls.filter(([u]) => String(u).endsWith("/handoff/snooze"));

  // The compact routes keep a phase the way the server does; every other call answers ok.
  const serveCompact = () => {
    let phase: string | null = null;
    vi.mocked(authenticatedFetch).mockImplementation(
      (input: URL | RequestInfo, init?: RequestInit) => {
        if (!String(input).endsWith("/compact")) return json({ ok: true });
        if (init?.method === "POST") {
          phase = "queued";
          return json({ session_id: "s1", phase }, 202);
        }
        if (init?.method === "DELETE") {
          phase = null;
          return json({ session_id: "s1", phase });
        }
        return json({ session_id: "s1", phase, failure: null });
      },
    );
  };

  beforeEach(() => {
    serveCompact();
  });

  afterEach(() => {
    resetAeCompactPlans();
    vi.mocked(startAeCompactPlan).mockClear();
  });

  it("shows the size and Compact and Not now when the label asks", async () => {
    renderDock([], [], SUGGEST);
    const lead = await screen.findByTestId("ae-dock-lead");
    expect(lead.textContent).toContain("370k tokens. Full context processed each reply.");
    expect(within(lead).getByTestId("ae-dock-compact")).toBeTruthy();
    expect(within(lead).getByTestId("ae-dock-context-later")).toBeTruthy();
  });

  it("keeps Compact whole on a phone: the label truncates and the strip drops Not now", async () => {
    renderDock([], [], SUGGEST);
    const lead = await screen.findByTestId("ae-dock-lead");
    const phoneLabel = within(lead).getByText("370k tokens");
    expect(phoneLabel.className).toContain("min-w-0");
    expect(phoneLabel.className).toContain("truncate");
    expect(phoneLabel.className).not.toContain("shrink-0");
    expect(within(lead).getByTestId("ae-dock-context-later").className).toContain(
      "hidden md:inline-flex",
    );
    // The opened tray keeps Not now on every width.
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    const tray = await screen.findByTestId("ae-dock-tray");
    const later = within(tray).getByTestId("ae-dock-context-later");
    expect(later.className).not.toContain("hidden");
  });

  it("is absent without the label, when snoozed, or for a different open chat", async () => {
    const none = renderDock([], [], { "ae.status": "working" });
    await waitFor(() =>
      expect(none.container.querySelector("[data-testid=ae-dock-lead]")).toBeNull(),
    );
    cleanup();
    const snoozed = renderDock([], [], { ...SUGGEST, "ae.handoff": "snoozed" });
    expect(snoozed.container.querySelector("[data-testid=ae-dock-lead]")).toBeNull();
    cleanup();
    const other = renderDock([], [], SUGGEST);
    await screen.findByTestId("ae-dock-lead");
    act(() => useChatStore.setState({ conversationId: "elsewhere" }));
    await waitFor(() =>
      expect(other.container.querySelector("[data-testid=ae-dock-lead]")).toBeNull(),
    );
  });

  it.each([
    ["a family child", { "ae.orch": "conv_lead" }],
    ["a reviewer", { "ae.role": "reviewer" }],
    ["a fork", { "omnigent.fork.source_id": "conv_x" }],
    ["a side chat", { "omnigent.side_chat": "1" }],
    ["a Codex chat", { "omnigent.wrapper": "codex-native-ui" }],
  ])("shows no card for %s with a stale suggest label", async (_name, extra) => {
    const view = renderDock([], [], { ...SUGGEST, ...extra });
    await waitFor(() => expect(readsBesidesProgress()).toEqual([]));
    expect(view.container.querySelector("[data-testid=ae-dock-lead]")).toBeNull();
    expect(view.container.querySelector("[data-testid=ae-dock-compact]")).toBeNull();
  });

  it("Compact asks twice and queues a compact with snooze for the card's chat", async () => {
    renderDock([], [], SUGGEST);
    const button = await screen.findByTestId("ae-dock-compact");
    fireEvent.click(button);
    expect(button.textContent).toBe("Compact now?");
    expect(startAeCompactPlan).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(startAeCompactPlan).toHaveBeenCalledTimes(1);
    expect(vi.mocked(startAeCompactPlan).mock.calls[0]).toEqual(["s1", { snooze: true }]);
    // The server snoozes after it compacted: the page never posts a snooze for Compact.
    await waitFor(() => expect(button.textContent).toBe("Cancel compact"));
    expect(snoozeCalls()).toHaveLength(0);
  });

  it("a queued Compact shows Cancel, and a click cancels it", async () => {
    renderDock([], [], SUGGEST);
    const button = await screen.findByTestId("ae-dock-compact");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toBe("Cancel compact"));
    expect(button.getAttribute("data-compact-plan")).toBe("queued");
    fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toBe("Compact"));
  });

  it("offers to queue Compact while the chat is running instead of disabling it", async () => {
    renderDock([], [], SUGGEST);
    act(() => useChatStore.setState({ sessionStatus: "running" }));
    try {
      const button = await screen.findByTestId("ae-dock-compact");
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
      expect(button.textContent).toBe("Queue compact?");
    } finally {
      // The store keeps a per-session copy that the next render of "s1" would restore.
      act(() => useChatStore.setState({ sessionStatus: "idle" }));
    }
  });

  it("Not now posts the snooze and nothing else", async () => {
    const compact = vi.fn(() => Promise.resolve());
    renderDock([], [], SUGGEST);
    useChatStore.setState({ compact });
    fireEvent.click(await screen.findByTestId("ae-dock-context-later"));
    await waitFor(() => expect(snoozeCalls()).toHaveLength(1));
    expect(compact).not.toHaveBeenCalled();
  });

  it("treats a 409 from Not now as a quiet no-op", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ error: { message: "this chat already handed off" } }, 409),
    );
    const seen: unknown[] = [];
    const listen = (event: Event) => seen.push((event as CustomEvent).detail.content);
    window.addEventListener("omnigent:toast", listen);
    try {
      renderDock([], [], SUGGEST);
      fireEvent.click(await screen.findByTestId("ae-dock-context-later"));
      await waitFor(() => expect(snoozeCalls()).toHaveLength(1));
      await waitFor(() => expect(screen.getByTestId("ae-dock-context-later")).not.toBeDisabled());
      expect(seen).toEqual([]);
    } finally {
      window.removeEventListener("omnigent:toast", listen);
    }
  });

  it("shows the server's refusal under the Compact button", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(
      (input: URL | RequestInfo, init?: RequestInit) =>
        String(input).endsWith("/compact") && init?.method === "POST"
          ? json(
              { error: { code: "ae_compact_unsupported", message: "Send /compact instead." } },
              422,
            )
          : json({ phase: null, failure: null }),
    );
    renderDock([], [], SUGGEST);
    const button = await screen.findByTestId("ae-dock-compact");
    fireEvent.click(button);
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe("Send /compact instead.");
  });

  it("tells the viewer when Not now is refused", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ error: { message: "only the owner can change session s1" } }, 403),
    );
    const seen: unknown[] = [];
    const listen = (event: Event) => seen.push((event as CustomEvent).detail.content);
    window.addEventListener("omnigent:toast", listen);
    try {
      renderDock([], [], SUGGEST);
      fireEvent.click(await screen.findByTestId("ae-dock-context-later"));
      await waitFor(() => expect(seen).toHaveLength(1));
      expect(String(seen[0])).toContain("Could not snooze this chat");
    } finally {
      window.removeEventListener("omnigent:toast", listen);
    }
  });
});

describe("the dock with the chat's progress", () => {
  /** The dock's own routes, plus a progress view for this chat. */
  function serveWithProgress(cards: Record<number, AePrCard>) {
    serve(cards);
    const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
    vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
      String(input).endsWith("/progress") ? json(AE_PROGRESS_SAMPLE) : routes(input, init),
    );
  }

  it("record alone: progress and a caret in the bar, no second row", async () => {
    serveWithProgress({});
    renderDock([]);
    const button = await screen.findByTestId("ae-progress-track");
    expect(button.parentElement).toBe(screen.getByTestId("ae-action-dock"));
    expect(button).toHaveClass("order-first", "flex-1", "min-w-0");
    expect(button).toHaveAccessibleName(/^Progress: 5 left, .*\. Open the timeline$/);
    expect(screen.getByTestId("ae-timeline-caret")).toBeTruthy();
    expect(screen.queryByTestId("ae-dock-caret")).toBeNull();
    expect(screen.queryByTestId("ae-dock-row")).toBeNull();
    // The chips' icon-only rule keys on this marker.
    expect(screen.getByTestId("ae-action-dock")).toHaveAttribute("data-ae-dock-items");
  });

  it("record and an item: both rows, the item's sentence in the second", async () => {
    serveWithProgress({ 180: card(180) });
    renderDock([`Opened ${url(180)}`], [question]);
    await screen.findByTestId("ae-progress-track");
    const row = await screen.findByTestId("ae-dock-row");
    expect(row).toHaveAttribute("data-ae-dock-row");
    expect(row).toHaveTextContent("Run the inotify fix now or park it?");
    expect(within(row).queryByTestId("ae-progress-track")).toBeNull();
    expect(within(row).getByTestId("ae-dock-caret")).toBeTruthy();
    expect(await within(row).findByTestId("ae-dock-badge")).toBeTruthy();
  });

  async function renderBoth() {
    serveWithProgress({ 180: card(180) });
    renderDock([`Opened ${url(180)}`], [question]);
    await screen.findByTestId("ae-dock-badge");
    return {
      track: await screen.findByTestId("ae-progress-track"),
      timelineCaret: screen.getByTestId("ae-timeline-caret"),
      listCaret: screen.getByTestId("ae-dock-caret"),
    };
  }

  it("no press on either row, the timeline or the confirm submits the message box", async () => {
    const { track, timelineCaret, listCaret } = await renderBoth();
    expectNoSubmitButtons();
    pressQuietly(track);
    expectNoSubmitButtons();
    pressQuietly(timelineCaret);
    pressQuietly(screen.getByTestId("ae-dock-badge"));
    expectNoSubmitButtons();
    pressQuietly(listCaret);
    // The strip's lead is the question; the merge item shows once its list is open.
    pressQuietly(listCaret);
    pressQuietly(screen.getByTestId("ae-dock-jump"));
  });

  it("a merge confirm shows the pull request's title in full, wrapped to two lines", async () => {
    const title =
      "Show what each choice does, add Explain more, and let every waiting item be cleared";
    serveWithProgress({ 180: card(180, { title }) });
    renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-progress-track");
    pressQuietly(await screen.findByTestId("ae-dock-merge"));
    const shown = screen.getByTestId("ae-dock-confirm-title");
    expect(shown).toHaveTextContent(`#180 ${title}`);
    expect(shown).toHaveClass("line-clamp-2", "wrap-anywhere");
  });

  it("the confirm tray's buttons never submit the message box", async () => {
    serveWithProgress({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-progress-track");
    const merge = await screen.findByTestId("ae-dock-merge");
    expectNoSubmitButtons();
    pressQuietly(merge);
    expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
    expect(screen.getByTestId("ae-dock-confirm")).toBeTruthy();
    expectNoSubmitButtons();
    const confirm = () => within(screen.getByTestId("ae-dock-confirm"));
    for (const method of confirm().queryAllByRole("radio")) pressQuietly(method);
    pressQuietly(confirm().getByRole("button", { name: "Cancel" }));
    pressQuietly(merge);
    pressQuietly(confirm().getByRole("button", { name: /into main/ }));
    await waitFor(() =>
      expect(
        vi
          .mocked(authenticatedFetch)
          .mock.calls.some(([path]) => String(path).endsWith("/180/merge")),
      ).toBe(true),
    );
  });

  it("the timeline tray never renders the dock's list", async () => {
    const { track } = await renderBoth();
    fireEvent.click(track);
    const tray = screen.getByTestId("ae-dock-tray");
    expect(tray).toHaveAttribute("data-ae-tray", "timeline");
    expect(screen.getByTestId("ae-dock-scroll")).toHaveClass(
      "max-h-[45dvh]",
      "overflow-y-auto",
      // Up and down only, with a thin bar on a clear track. The 8 px gutter
      // (-mx-2 px-2) is what keeps an open ask's tinted row unclipped.
      "overflow-x-hidden",
      "-mx-2",
      "px-2",
      "[scrollbar-width:thin]",
      "[scrollbar-color:var(--muted-foreground)_transparent]",
    );
    expect(within(tray).getByTestId("ae-progress-sheet")).toBeTruthy();
    expect(screen.queryByTestId("ae-dock-list")).toBeNull();
    // The row keeps its lead item while the timeline is open.
    expect(screen.getByTestId("ae-dock-row")).toHaveTextContent("Run the inotify fix now");
  });

  describe("on a phone the open timeline fits what it holds", () => {
    beforeEach(() => {
      viewport.mobile = true;
    });

    it("caps the pane at 62% and keeps the chat's message box and its draft", async () => {
      const { track } = await renderBoth();
      const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
      fireEvent.change(box, { target: { value: "half a thought" } });
      fireEvent.click(track);
      const tray = screen.getByTestId("ae-dock-tray");
      expect(tray).not.toHaveAttribute("data-ae-full");
      expect(screen.getByTestId("ae-dock-scroll")).toHaveClass("max-md:max-h-[62dvh]");
      // No screen-filling pane: the message box stays, with no Close row to get back to it.
      expect(screen.queryByTestId("ae-full-close")).toBeNull();
      expect(screen.getByTestId("form").matches(":has([data-ae-full])")).toBe(false);
      expect(screen.getByRole("textbox", { name: "Message" })).toBe(box);
      expect(box.value).toBe("half a thought");
      expect(screen.getByTestId("ae-dock-row")).toHaveClass("bottom-0");
    });

    it("re-measures when the bar moves without resizing: keyboard or chat column", async () => {
      const observers: { fire: () => void; targets: Element[] }[] = [];
      class StubObserver {
        targets: Element[] = [];
        fire: () => void;
        constructor(fire: () => void) {
          this.fire = fire;
          observers.push(this);
        }
        observe(target: Element) {
          this.targets.push(target);
        }
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal("ResizeObserver", StubObserver);
      const visual = new EventTarget();
      vi.stubGlobal("visualViewport", visual);
      // The bar keeps its size and only its top moves; jsdom lays nothing out.
      let barTop = 700;
      const rect = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(() => ({ top: 0, bottom: barTop }) as DOMRect);
      try {
        const { track } = await renderBoth();
        fireEvent.click(track);
        const scroll = screen.getByTestId("ae-dock-scroll");
        // 62% of jsdom's 768 px window, under the 692 px above the bar.
        expect(scroll.style.maxHeight).toBe("476px");
        expect(scroll.style.height).toBe("");
        // A keyboard opens: iOS shrinks the shell, no window resize.
        barTop = 400;
        act(() => {
          visual.dispatchEvent(new Event("resize"));
        });
        expect(scroll.style.maxHeight).toBe("392px");
        barTop = 650;
        act(() => {
          visual.dispatchEvent(new Event("scroll"));
        });
        expect(scroll.style.maxHeight).toBe("476px");
        // The chat column changes height and the bar rides along unresized.
        const column = observers.find((one) => one.targets.includes(document.documentElement))!;
        barTop = 300;
        act(() => column.fire());
        expect(scroll.style.maxHeight).toBe("292px");
      } finally {
        rect.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it("stops below the floating chat header when the keyboard shrinks the window", async () => {
      vi.stubGlobal("ResizeObserver", undefined);
      const visual = new EventTarget();
      vi.stubGlobal("visualViewport", visual);
      const header = document.createElement("div");
      header.className = "chat-header";
      document.body.append(header);
      let barTop = 700;
      const rect = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          return { top: 0, bottom: this === header ? 56 : barTop } as DOMRect;
        });
      try {
        const { track } = await renderBoth();
        fireEvent.click(track);
        const scroll = screen.getByTestId("ae-dock-scroll");
        barTop = 400;
        act(() => {
          visual.dispatchEvent(new Event("resize"));
        });
        // 400 above the bar, less the 56 px header and the 8 px gap.
        expect(scroll.style.maxHeight).toBe("336px");
      } finally {
        rect.mockRestore();
        header.remove();
        vi.unstubAllGlobals();
      }
    });

    it("a split pane keeps the desktop cap, though its frame is phone narrow", async () => {
      viewport.splitPane = true;
      const rect = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(() => ({ top: 0, bottom: 700 }) as DOMRect);
      try {
        const { track } = await renderBoth();
        fireEvent.click(track);
        // 45% of the 768 px window.
        expect(screen.getByTestId("ae-dock-scroll").style.maxHeight).toBe("345px");
      } finally {
        rect.mockRestore();
      }
    });

    it("keeps the dock's list tray as it is", async () => {
      const { listCaret } = await renderBoth();
      fireEvent.click(listCaret);
      expect(screen.getByTestId("ae-dock-tray")).not.toHaveAttribute("data-ae-full");
      expect(screen.queryByTestId("ae-full-close")).toBeNull();
    });
  });

  it("on a desktop the timeline caps at 45% and keeps the message box", async () => {
    const { track } = await renderBoth();
    fireEvent.click(track);
    expect(screen.getByTestId("ae-dock-scroll")).toHaveClass("max-h-[45dvh]");
    expect(screen.queryByTestId("ae-full-close")).toBeNull();
    expect(screen.getByTestId("form").matches(":has([data-ae-full])")).toBe(false);
  });

  it("the dock tray never renders the timeline", async () => {
    const { listCaret } = await renderBoth();
    fireEvent.click(listCaret);
    const tray = screen.getByTestId("ae-dock-tray");
    expect(tray).toHaveAttribute("data-ae-tray", "dock");
    expect(within(tray).getByTestId("ae-dock-list")).toHaveClass("max-h-[120px]");
    expect(screen.queryByTestId("ae-progress-sheet")).toBeNull();
    expect(within(tray).queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.getByTestId("ae-dock-row")).toHaveTextContent("2 waiting");
  });

  it("opening one tray closes the other, and each caret says which is open", async () => {
    const { track, timelineCaret, listCaret } = await renderBoth();
    const expanded = () =>
      [track, timelineCaret, listCaret].map((el) => el.getAttribute("aria-expanded"));
    expect(timelineCaret).toHaveAccessibleName("Show the progress timeline");
    expect(listCaret).toHaveAccessibleName("Show all 2 waiting");
    fireEvent.click(timelineCaret);
    expect(expanded()).toEqual(["true", "true", "false"]);
    expect(timelineCaret).toHaveAttribute("aria-controls", screen.getByTestId("ae-dock-tray").id);
    expect(listCaret).not.toHaveAttribute("aria-controls");
    fireEvent.click(listCaret);
    expect(expanded()).toEqual(["false", "false", "true"]);
    expect(screen.getAllByTestId("ae-dock-tray")).toHaveLength(1);
    expect(listCaret).toHaveAttribute("aria-controls", screen.getByTestId("ae-dock-tray").id);
    expect(timelineCaret).not.toHaveAttribute("aria-controls");
    fireEvent.click(timelineCaret);
    expect(expanded()).toEqual(["true", "true", "false"]);
    expect(screen.queryByTestId("ae-dock-list")).toBeNull();
    fireEvent.click(timelineCaret);
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  async function renderMerge() {
    serveWithProgress({ 180: card(180) });
    const view = renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-progress-track");
    const merge = await screen.findByTestId("ae-dock-merge");
    return { ...view, merge };
  }
  /** Moves the pull request to a state, as a poll would. */
  function setPr(qc: QueryClient, state: "open" | "closed") {
    const [query] = qc.getQueryCache().findAll({
      predicate: (q) => q.queryKey[0] === "ae-pr" && q.queryKey[2] === 180,
    });
    act(() => qc.setQueryData(query!.queryKey, card(180, { state })));
  }

  it("Merge on the strip opens a tray holding only the confirm", async () => {
    const { merge } = await renderMerge();
    fireEvent.click(merge);
    const tray = screen.getByTestId("ae-dock-tray");
    expect(within(tray).getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    // The strip keeps the item, its Merge pressed; the tray does not repeat the line.
    expect(within(tray).queryByTestId("ae-dock-merge")).toBeNull();
    expect(merge).toHaveAttribute("aria-expanded", "true");
    expect(merge).toHaveAttribute("aria-controls", tray.id);
    fireEvent.click(within(tray).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(merge).not.toHaveAttribute("aria-controls");
  });

  it("the list caret reads closed over the confirm tray, and swaps in the list", async () => {
    const { merge } = await renderMerge();
    fireEvent.click(merge);
    const caret = screen.getByTestId("ae-dock-caret");
    expect(caret).toHaveAttribute("aria-expanded", "false");
    expect(caret).not.toHaveAttribute("aria-controls");
    expect(caret).toHaveAccessibleName("Show all 1 waiting");
    fireEvent.click(caret);
    expect(caret).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByTestId("ae-dock-list");
    expect(within(list).getByTestId("ae-dock-merge")).toBeTruthy();
    expect(within(list).queryByRole("group", { name: "Confirm merge" })).toBeNull();
  });

  it("Escape hands focus back to the Merge button that opened the confirm", async () => {
    const { merge } = await renderMerge();
    fireEvent.click(merge);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(merge).toHaveFocus();
  });

  it.each(["ae-dock-caret", "ae-timeline-caret"])(
    "Escape hands focus back to %s when it opened the tray",
    async (testId) => {
      await renderMerge();
      const caret = screen.getByTestId(testId);
      fireEvent.click(caret);
      const tray = screen.getByTestId("ae-dock-tray");
      const inside = within(tray).getAllByRole("button")[0]!;
      inside.focus();
      fireEvent.keyDown(inside, { key: "Escape" });
      expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
      expect(caret).toHaveFocus();
    },
  );

  it("never leaves an empty tray behind when the confirmed item goes away", async () => {
    // A second item stays, so the dock still has something to list.
    serveWithProgress({ 180: card(180), 181: card(181) });
    const { qc } = renderDock([`Opened ${url(180)} and ${url(181)}`]);
    await screen.findByTestId("ae-progress-track");
    await waitFor(() => expect(screen.getByTestId("ae-dock-lead").textContent).toContain("#180"));
    fireEvent.click(screen.getByTestId("ae-dock-merge"));
    // The tray must leave whole: an item removed from a tray still up is the empty frame.
    const removed: MutationRecord[] = [];
    const observer = new MutationObserver((records) => removed.push(...records));
    observer.observe(screen.getByTestId("ae-dock-list"), { childList: true });
    setPr(qc, "closed");
    await waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
    removed.push(...observer.takeRecords());
    observer.disconnect();
    expect(removed).toEqual([]);
  });

  it("a list that empties does not reopen for the next item", async () => {
    const { qc } = await renderMerge();
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    expect(screen.getByTestId("ae-dock-list")).toBeTruthy();
    setPr(qc, "closed");
    await waitFor(() => expect(screen.queryByTestId("ae-dock-row")).toBeNull());
    setPr(qc, "open");
    await screen.findByTestId("ae-dock-merge");
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  it("a reveal with nothing listed does not open the next item by itself", async () => {
    const { qc } = await renderMerge();
    setPr(qc, "closed");
    await waitFor(() => expect(screen.queryByTestId("ae-dock-row")).toBeNull());
    act(() => aeRevealDock("merge"));
    setPr(qc, "open");
    await screen.findByTestId("ae-dock-merge");
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  it("an open timeline does not come back with a later record", async () => {
    const { qc } = await renderMerge();
    fireEvent.click(screen.getByTestId("ae-progress-track"));
    const [query] = qc.getQueryCache().findAll({
      predicate: (q) => JSON.stringify(q.state.data ?? null).includes('"hasRecord":true'),
    });
    const record = query!.state.data;
    act(() => qc.setQueryData(query!.queryKey, null));
    await waitFor(() => expect(screen.queryByTestId("ae-progress-track")).toBeNull());
    act(() => qc.setQueryData(query!.queryKey, record));
    await screen.findByTestId("ae-progress-track");
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  it("Merge pressed on the strip over the timeline swaps in only the confirm", async () => {
    serveWithProgress({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    const track = await screen.findByTestId("ae-progress-track");
    const merge = await screen.findByTestId("ae-dock-merge");
    fireEvent.click(track);
    fireEvent.click(screen.getByTestId("ae-dock-merge"));
    expect(screen.queryByTestId("ae-progress-sheet")).toBeNull();
    expect(track).toHaveAttribute("aria-expanded", "false");
    const list = screen.getByTestId("ae-dock-list");
    expect(within(list).getByRole("group", { name: "Confirm merge" })).toBeTruthy();
    expect(within(list).queryByTestId("ae-dock-merge")).toBeNull();
    expect(screen.getByTestId("ae-dock-row")).not.toHaveTextContent("waiting");
    expect(merge).toBeTruthy();
    // A second press closes it.
    fireEvent.click(screen.getByTestId("ae-dock-merge"));
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
  });

  it("a second press on the progress button closes the tray", async () => {
    serveWithProgress({});
    renderDock([], [question]);
    const button = await screen.findByTestId("ae-progress-track");
    fireEvent.click(button);
    expect(button).toHaveAccessibleName(/\. Close the timeline$/);
    const caret = screen.getByTestId("ae-timeline-caret");
    expect(caret).toHaveAttribute("aria-controls", screen.getByTestId("ae-dock-tray").id);
    fireEvent.click(button);
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(caret).not.toHaveAttribute("aria-controls");
  });

  it("the open tray's cap follows the bar and the message box as they change size", async () => {
    const observers: { fire: () => void; targets: Element[]; disconnected: boolean }[] = [];
    class StubObserver {
      targets: Element[] = [];
      disconnected = false;
      fire: () => void;
      constructor(fire: () => void) {
        this.fire = fire;
        observers.push(this);
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      unobserve() {}
      disconnect() {
        this.disconnected = true;
      }
    }
    vi.stubGlobal("ResizeObserver", StubObserver);
    // jsdom lays nothing out: the bar stands in as the offset parent, and every
    // box ends where the bar's top is said to be.
    const bar = document.createElement("div");
    const composer = document.createElement("div");
    composer.setAttribute("data-composer-card", "");
    document.body.append(bar, composer);
    const parent = vi
      .spyOn(HTMLElement.prototype, "offsetParent", "get")
      .mockImplementation(() => bar);
    let barTop = 300;
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => ({ top: 0, bottom: barTop }) as DOMRect);
    try {
      serveWithProgress({});
      renderDock([], [question]);
      const button = await screen.findByTestId("ae-progress-track");
      fireEvent.click(button);
      const scroll = screen.getByTestId("ae-dock-scroll");
      expect(scroll.style.maxHeight).toBe("292px");
      const cap = observers.find((one) => one.targets.includes(bar))!;
      // The form and the chat column too: either can move the bar without resizing it.
      expect(cap.targets).toEqual([
        bar,
        composer,
        screen.getByTestId("form"),
        document.documentElement,
      ]);
      barTop = 200;
      act(() => cap.fire());
      expect(scroll.style.maxHeight).toBe("192px");
      fireEvent.click(button);
      expect(cap.disconnected).toBe(true);
    } finally {
      parent.mockRestore();
      rect.mockRestore();
      bar.remove();
      composer.remove();
      vi.unstubAllGlobals();
    }
  });

  it("heads the timeline tray above the sheet's own heading", async () => {
    serveWithProgress({});
    renderDock([]);
    fireEvent.click(await screen.findByTestId("ae-progress-track"));
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(["Timeline"]);
  });

  it("puts a pop-up's paused band above the timeline, which folds under it", async () => {
    serveWithProgress({});
    renderDock([], [question]);
    fireEvent.click(await screen.findByTestId("ae-progress-track"));
    const band = screen.getByTestId("ae-paused-band");
    const fold = screen.getByTestId("ae-timeline-fold");
    expect(band.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fold).toHaveAttribute("aria-expanded", "false");
  });

  it("Escape without progress hands focus from the tray to the caret", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    fireEvent.click(await screen.findByTestId("ae-dock-merge"));
    const inside = within(screen.getByTestId("ae-dock-tray")).getAllByRole("button")[0]!;
    inside.focus();
    fireEvent.keyDown(inside, { key: "Escape" });
    expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
    expect(screen.getByTestId("ae-dock-caret")).toHaveFocus();
  });

  it("no record: no progress, and the list keeps its own sizes", async () => {
    serve({ 180: card(180) });
    renderDock([`Opened ${url(180)}`]);
    await screen.findByTestId("ae-dock-merge");
    expect(screen.queryByTestId("ae-progress-track")).toBeNull();
    fireEvent.click(screen.getByTestId("ae-dock-caret"));
    expect(screen.getByTestId("ae-dock-list")).toHaveClass("max-h-[120px]");
    expect(screen.getByTestId("ae-dock-scroll")).toHaveClass("contents");
    expect(screen.queryByTestId("ae-progress-sheet")).toBeNull();
    expect(screen.queryByText("Needs you")).toBeNull();
  });
});

describe("the dock with this chat's open questions", () => {
  const ask = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
    id: "card_budget",
    kind: "decide",
    text: "What monthly picture budget? 247 calendar events wait for a picture.",
    choices: ["$10 a month", "$20 a month", "Keep $5"],
    pictures: [],
    session_id: "s1",
    session_title: "Drizzle List",
    asked_at: Date.now() / 1000 - 600,
    url: "/c/s1?message=resp_1",
    ...over,
  });
  const OWNERS = ask({
    id: "card_owners",
    kind: "task",
    text: "Add two CODEOWNERS lines for the picture pin tests",
    choices: [],
    asked_at: Date.now() / 1000 - 3600,
  });

  /** The dock's own routes, an optional progress view, and the sidebar's waiting list. */
  function renderWithQuestions(
    progress: object | null,
    items: AeWaitingItem[],
    pending: Question[] = [],
    bySession?: Record<string, number>,
  ) {
    serve({});
    const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
    vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
      String(input).endsWith("/progress")
        ? progress
          ? json(progress)
          : json({}, 404)
        : routes(input, init),
    );
    const view = renderDock([], pending);
    act(() => {
      view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
        items,
        counts: {},
        total: items.length,
        degraded: [],
        ...(bySession ? { counts_by_session: bySession } : {}),
      });
    });
    return view;
  }

  /** The plan sample with its first reachable user step (s11) waiting on the budget card. */
  const PLAN_WITH_CARD = {
    ...AE_PROGRESS_PLAN_SAMPLE,
    asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((one) => ({
      ...one,
      checkpoints: one.checkpoints.map((step) =>
        step.id === "s11" ? { ...step, card_id: "card_budget" } : step,
      ),
    })),
  };

  // Review round 1 on PR 822: the band followed the cards, so a chat paused only on a pop-up
  // had no track, and answering the last card took the band away while the pop-up still held.
  it("gives a chat paused only on a pop-up its track and the pink band, with no cards", async () => {
    renderWithQuestions(null, [], [question]);
    const track = await screen.findByTestId("ae-progress-track");
    expect(within(track).getByTestId("ae-progress-paused")).toHaveTextContent("1 paused");
    expect(within(track).queryByTestId("ae-progress-on-you")).toBeNull();
    pressQuietly(track);
    const band = within(screen.getByTestId("ae-dock-tray")).getByTestId("ae-paused-band");
    expect(within(band).getByText("Run the inotify fix now or park it?")).toBeTruthy();
    expect(within(band).getByRole("button", { name: /Jump to it/ })).toBeTruthy();
    expect(screen.queryByTestId("ae-q-card")).toBeNull();
  });

  // Review round 1, G2: the server counts this pop-up once, and the track drew it twice.
  it("counts its own pop-up once: 1 paused and no on-you pill, the band in the tray", async () => {
    const popup = ask({ id: "prompt:el_1", kind: "prompt", choices: [], text: "wants Bash" });
    renderWithQuestions(null, [popup], [question], { s1: 1 });
    const track = await screen.findByTestId("ae-progress-track");
    expect(within(track).getByTestId("ae-progress-paused")).toHaveTextContent("1 paused");
    expect(within(track).queryByTestId("ae-progress-on-you")).toBeNull();
    pressQuietly(track);
    expect(within(screen.getByTestId("ae-dock-tray")).getByTestId("ae-paused-band")).toBeTruthy();
  });

  it("keeps the band and its Jump link after the last card is answered, while the pop-up holds", async () => {
    const view = renderWithQuestions(null, [ask()], [question]);
    pressQuietly(await screen.findByTestId("ae-progress-track"));
    const tray = within(screen.getByTestId("ae-dock-tray"));
    expect(tray.getByTestId("ae-q-card")).toBeTruthy();
    expect(tray.getByTestId("ae-paused-band")).toBeTruthy();
    // The card is answered: the waiting list drops it.
    act(() => {
      view.qc.setQueryData(AE_WAITING_QUERY_KEY, { items: [], counts: {}, total: 0, degraded: [] });
    });
    await waitFor(() => expect(screen.queryByTestId("ae-q-card")).toBeNull());
    const band = within(screen.getByTestId("ae-dock-tray")).getByTestId("ae-paused-band");
    expect(within(band).getByRole("button", { name: /Jump to it/ })).toBeTruthy();
    expect(
      within(screen.getByTestId("ae-progress-track")).getByTestId("ae-progress-paused"),
    ).toHaveTextContent("1 paused");
  });

  describe("W4: the queued line has its own row (vote 2B)", () => {
    const QUEUED = {
      ...ask({ id: "card_done" }),
      queue_id: "q1",
      queued_line: "$20 a month",
      queued_at: 1,
      queued_act: "answer",
    } as AeWaitingItem;
    function withQueued(view: { qc: QueryClient }) {
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, (list: object | undefined) => ({
          ...list,
          queued: [QUEUED],
        }));
      });
    }

    function withQueuedCard(view: { qc: QueryClient }, id: string) {
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, (list: object | undefined) => ({
          ...list,
          queued: [{ ...QUEUED, id }],
        }));
      });
    }

    it("sits at the top of an open tray, and only there", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [OWNERS], [], { s1: 1 });
      withQueued(view);
      const track = await screen.findByTestId("ae-progress-track");
      pressQuietly(track);
      const tray = screen.getByTestId("ae-dock-tray");
      const line = within(tray).getByTestId("ae-queued-answers");
      expect(tray.firstElementChild).toBe(line);
      expect(screen.getAllByTestId("ae-queued-answers")).toHaveLength(1);
      expect(within(line).getByTestId("ae-queued-line").textContent).toBe(
        "1 answered · sends when the chat is free",
      );
      // Show opens the list in place, inside the tray, not as a popover past its edge.
      fireEvent.click(within(line).getByTestId("ae-queued-show"));
      expect(within(line).getByTestId("ae-queued-list").className).not.toMatch(/\babsolute\b/);
    });

    // Guards 0731's rule: a queued card covers the step that names it.
    it("holds no task row for the step whose card's answer is queued (0731)", async () => {
      const view = renderWithQuestions(PLAN_WITH_CARD, [], [], { s1: 1 });
      withQueuedCard(view, "card_budget");
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const tray = screen.getByTestId("ae-dock-tray");
      expect(within(tray).getByTestId("ae-queued-answers")).toBeTruthy();
      const rows = within(tray)
        .queryAllByTestId("ae-progress-move")
        .map((row) => row.dataset.item);
      expect(rows).not.toContain("step:s1:s11");
    });

    // Patch 0753: the queued answer sent, the card left the list, and the progress view still
    // says the step is open until it is read again. No task row shows once it is read.
    it("reads the progress view again when the queued card leaves, with no task row after", async () => {
      let settled = false;
      const open = PLAN_WITH_CARD;
      const closed = {
        ...PLAN_WITH_CARD,
        asks: PLAN_WITH_CARD.asks.map((one) => ({
          ...one,
          checkpoints: one.checkpoints.map((step) =>
            step.id === "s11" ? { ...step, state: "done", card_id: null } : step,
          ),
        })),
      };
      const view = renderWithQuestions(open, [], [], { s1: 1 });
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
        String(input).endsWith("/progress") ? json(settled ? closed : open) : routes(input, init),
      );
      withQueuedCard(view, "card_budget");
      const track = await screen.findByTestId("ae-progress-track");
      const rows = () => screen.queryAllByTestId("ae-progress-move").map((row) => row.dataset.item);
      pressQuietly(track);
      expect(rows()).not.toContain("step:s1:s11");
      // The answer sends: the card leaves the queue while the stale view still says open.
      settled = true;
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
          items: [],
          queued: [],
          counts: {},
          total: 0,
          degraded: [],
        });
      });
      await vi.waitFor(() =>
        expect(
          vi
            .mocked(authenticatedFetch)
            .mock.calls.filter(([path]) => String(path).endsWith("/progress")).length,
        ).toBeGreaterThan(1),
      );
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 100);
      });
      expect(rows()).not.toContain("step:s1:s11");
    });

    // Re-shoot after patch 0707: with a progress record the tray closes after the last card,
    // and the held answers' Undo was out of reach until the tray was opened again.
    it("keeps a short line with Undo beside the track while the tray is closed", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [], [], {});
      withQueued(view);
      const track = await screen.findByTestId("ae-progress-track");
      expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
      const line = screen.getByTestId("ae-queued-answers");
      expect(within(line).getByTestId("ae-queued-line").textContent).toBe("1 answered");
      expect(within(line).getByTestId("ae-queued-line")).toHaveAttribute(
        "title",
        "1 answered · sends when the chat is free",
      );
      expect(within(line).getByTestId("ae-queued-undo-all")).toBeEnabled();
      // Right after the track, ahead of the bar's other chips.
      expect(line.className).toMatch(/\border-first\b/);
      expect(track.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // Re-shoot after patch 0707: at 390 px the bar's Show list, placed from the line's left
    // edge with its own width, ran 39 px past the right edge. It spans the bar, as the tray does.
    it("opens the bar's Show list across the bar, not from the line's left edge", async () => {
      const view = renderWithQuestions(null, [], [], {});
      withQueued(view);
      const line = await screen.findByTestId("ae-queued-answers");
      fireEvent.click(within(line).getByTestId("ae-queued-show"));
      const list = within(line).getByTestId("ae-queued-list");
      // It lies over the chat, so its ground is solid: the theme's popover colour lets text through.
      expect(list).toHaveClass("bg-card-solid");
      expect(line.className).not.toMatch(/\brelative\b/);
      expect(list.className).toMatch(/\babsolute\b/);
      expect(list.className).toMatch(/\binset-x-0\b/);
      expect(list.className).not.toMatch(/\bleft-0\b|w-\[/);
    });

    it("sits in the bar when the chat has no track to open a tray", async () => {
      const view = renderWithQuestions(null, [], [], {});
      withQueued(view);
      const line = await screen.findByTestId("ae-queued-answers");
      expect(screen.queryByTestId("ae-dock-tray")).toBeNull();
      expect(line.textContent).toContain("1 answered");
    });
  });

  describe("a handoff chat's questions (the Handed off band)", () => {
    const HANDED = ask({
      id: "card_lights",
      text: "When should the fix go live?",
      choices: ["Go live tonight", "Wait for the weekend test"],
      session_id: "h1",
      session_title: "Bedroom ceiling lights",
      url: "/c/h1?message=resp_9",
    });
    const LABELS = { h1: { "ae.opened_by": "s1" } } as Record<string, Record<string, string>>;
    const list = (over: Partial<AeWaitingList>) => ({
      items: [],
      counts: {},
      counts_by_session: {},
      total: 0,
      degraded: [],
      ...over,
    });

    /** The dock with the sidebar's rows holding this chat and the chats `LABELS` names. */
    function renderHanded(
      progress: object | null,
      items: AeWaitingItem[],
      bySession: Record<string, number>,
    ) {
      const view = renderWithQuestions(progress, items, [], bySession);
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
        String(input).includes("/v1/sessions?")
          ? json({
              data: ["s1", "h1"].map((id) => ({ id, labels: LABELS[id] ?? {}, updated_at: 1 })),
              has_more: false,
              last_id: null,
            })
          : routes(input, init),
      );
      return view;
    }

    it("makes a track and a tray by itself, with no record and nothing on this chat", async () => {
      renderHanded(null, [HANDED], { h1: 1 });
      const track = await screen.findByTestId("ae-progress-track");
      expect(within(track).getByTestId("ae-progress-handed-off")).toHaveTextContent("1 handed off");
      expect(within(track).queryByTestId("ae-progress-on-you")).toBeNull();
      expect(track).toHaveAccessibleName("1 handed off. Open the questions");
      pressQuietly(track);
      const band = within(screen.getByTestId("ae-dock-tray")).getByTestId("ae-handed-off");
      expect(within(band).getByTestId("ae-q-from")).toHaveTextContent("Bedroom ceiling lights");
      expect(screen.queryByTestId("ae-questions")).toBeNull();
      expect(screen.queryByTestId("ae-timeline-fold")).toBeNull();
      expectNoSubmitButtons();
    });

    it("leaves this chat's count, finish and own list as they are", async () => {
      const plain = renderWithQuestions(AE_PROGRESS_PLAN_SAMPLE, [ask()], [], { s1: 1 });
      const before = await screen.findByTestId("ae-progress-finish");
      const finish = before.textContent;
      plain.unmount();
      renderHanded(AE_PROGRESS_PLAN_SAMPLE, [ask(), HANDED], { s1: 1, h1: 1 });
      const pill = await screen.findByTestId("ae-progress-handed-off");
      expect(pill).toHaveTextContent("1 handed off");
      expect(screen.getByTestId("ae-progress-on-you")).toHaveTextContent("1 on you");
      expect(screen.getByTestId("ae-progress-finish").textContent).toBe(finish);
      pressQuietly(screen.getByTestId("ae-progress-track"));
      const own = within(screen.getByTestId("ae-questions")).getAllByTestId("ae-q-card");
      expect(own.map((one) => one.dataset.item)).toEqual(["card_budget"]);
    });

    it("comes after the folded timeline, and before it once unfolded", async () => {
      renderHanded(AE_PROGRESS_SAMPLE, [HANDED], { h1: 1 });
      await screen.findByTestId("ae-progress-handed-off");
      pressQuietly(screen.getByTestId("ae-progress-track"));
      const fold = screen.getByTestId("ae-timeline-fold");
      const band = screen.getByTestId("ae-handed-off");
      expect(fold).toHaveAttribute("aria-expanded", "false");
      expect(fold.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryAllByTestId("ae-progress-ask")).toHaveLength(0);
      pressQuietly(fold);
      const steps = screen.getAllByTestId("ae-progress-ask");
      expect(
        band.compareDocumentPosition(steps[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("keeps the tray open on the band when this chat's own last question goes", async () => {
      const view = renderHanded(AE_PROGRESS_SAMPLE, [ask(), HANDED], { s1: 1, h1: 1 });
      await screen.findByTestId("ae-progress-handed-off");
      pressQuietly(screen.getByTestId("ae-progress-track"));
      act(() => {
        view.qc.setQueryData(
          AE_WAITING_QUERY_KEY,
          list({ items: [HANDED], counts_by_session: { h1: 1 }, total: 1 }),
        );
      });
      await waitFor(() => expect(screen.queryByTestId("ae-questions")).toBeNull());
      expect(screen.getByTestId("ae-handed-off")).toBeTruthy();
    });

    it("keeps the tray open when the band's last question is answered in its own chat", async () => {
      const view = renderHanded(AE_PROGRESS_SAMPLE, [HANDED], { h1: 1 });
      await screen.findByTestId("ae-progress-handed-off");
      pressQuietly(screen.getByTestId("ae-progress-track"));
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, list({}));
      });
      await waitFor(() => expect(screen.queryByTestId("ae-handed-off")).toBeNull());
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
    });

    it("closes the tray when the band's last question is answered in the band", async () => {
      renderHanded(AE_PROGRESS_SAMPLE, [HANDED], { h1: 1 });
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      let answered = false;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) => {
        const path = String(input);
        if (path.endsWith("/cards/card_lights/answer")) {
          answered = true;
          return json({ ok: true, queue_id: "q9" });
        }
        return answered && path.startsWith("/v1/ae/cards/waiting")
          ? json(list({}))
          : routes(input, init);
      });
      await screen.findByTestId("ae-progress-handed-off");
      pressQuietly(screen.getByTestId("ae-progress-track"));
      const band = within(screen.getByTestId("ae-handed-off"));
      fireEvent.click(band.getByRole("button", { name: /Go live tonight/ }));
      await waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
      expect(answered).toBe(true);
    });

    it.each([
      ["Approve", "ae-q-look-approve", "/cards/card_look/approve-look"],
      ["the merge yes", "ae-q-look-merge", "/v1/ae/prs/acme/widgets/42/yes"],
    ])(
      "closes the tray when the band's last card is a look card and %s is pressed",
      async (_name, button, route) => {
        const sha = "0123456789abcdef0123456789abcdef01234567";
        const look = {
          ...HANDED,
          id: "card_look",
          kind: "look",
          choices: [],
          pictures: [{ path: "/shots/menu.png", session_id: "h1" }],
          merge_pr: { repo: "acme/widgets", number: 42, sha, title: "Fix the widget menu" },
        } as AeWaitingItem;
        const view = renderHanded(AE_PROGRESS_SAMPLE, [look], { h1: 1 });
        const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
        let pressed = false;
        vi.mocked(authenticatedFetch).mockImplementation((input, init) => {
          const path = String(input);
          if (path.endsWith(route) && init?.method === "POST") {
            pressed = true;
            return json({ sha, at: 1_765_500_000, covers_look: true });
          }
          if (path.startsWith("/v1/ae/git-mode?"))
            return json({ mode: "ask", ask_reason: "mode", owner_yes: false, head: sha });
          return routes(input, init);
        });
        await screen.findByTestId("ae-progress-handed-off");
        pressQuietly(screen.getByTestId("ae-progress-track"));
        fireEvent.click(await within(screen.getByTestId("ae-handed-off")).findByTestId(button));
        await waitFor(() => expect(pressed).toBe(true));
        await act(async () => {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
        });
        // The sidebar's reread, which finds the card settled.
        act(() => {
          view.qc.setQueryData(AE_WAITING_QUERY_KEY, list({}));
        });
        await waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
      },
    );

    it("keeps the tray open under a typed reply when the card is answered elsewhere", async () => {
      const view = renderHanded(null, [HANDED], { h1: 1 });
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      fireEvent.change(screen.getByTestId("ae-q-reply"), { target: { value: "after dinner" } });
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, list({}));
      });
      await waitFor(() =>
        expect(screen.getByTestId("ae-q-note")).toHaveTextContent("Answered elsewhere"),
      );
      expect(screen.getByTestId("ae-q-reply")).toHaveValue("after dinner");
      pressQuietly(screen.getByTestId("ae-q-dismiss"));
      await waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
    });

    it("takes back only the band's answers with Undo, not the handoff chat's other acts", async () => {
      const view = renderHanded(AE_PROGRESS_SAMPLE, [HANDED], { h1: 1 });
      await screen.findByTestId("ae-progress-handed-off");
      const queuedAct = (id: string, queue_id: string, queued_act: string, session_id = "h1") => ({
        ...HANDED,
        id,
        session_id,
        queue_id,
        queued_act,
        queued_line: id,
      });
      act(() => {
        view.qc.setQueryData(
          AE_WAITING_QUERY_KEY,
          list({
            queued: [
              queuedAct("card_lights", "q9", "answer"),
              queuedAct("card_old", "q8", "dismiss"),
              { ...queuedAct("step:h1:s2", "q7", "done"), kind: "step" },
              queuedAct("card_mine", "q6", "dismiss", "s1"),
            ],
          }),
        );
      });
      const line = await screen.findByTestId("ae-queued-answers");
      expect(screen.queryByTestId("ae-progress-handed-off")).toBeNull();
      expect(line).toHaveTextContent("2 answered");
      fireEvent.click(within(line).getByTestId("ae-queued-undo-all"));
      const undone = () =>
        vi
          .mocked(authenticatedFetch)
          .mock.calls.map(([input]) => String(input))
          .filter((path) => path.endsWith("/undo"));
      await waitFor(() =>
        expect(undone()).toEqual(["/v1/ae/queue/q6/undo", "/v1/ae/queue/q9/undo"]),
      );
    });

    it("shows no band in the master chat", async () => {
      const view = renderHanded(null, [HANDED], { h1: 1 });
      await screen.findByTestId("ae-progress-handed-off");
      act(() => {
        view.qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, {
          sessionId: "s1",
          waiting: 1,
          unseen: false,
        });
      });
      await waitFor(() => expect(screen.queryByTestId("ae-progress-handed-off")).toBeNull());
    });
  });

  describe("W9: the tray closes after the owner's last card", () => {
    // With a progress record the track and its tray stay after the cards go: the case that broke.
    /** Answer posts succeed; list reads give `before` until one does, then `after`. */
    function answerable(
      view: { qc: QueryClient },
      before: AeWaitingItem[],
      after: AeWaitingItem[],
    ) {
      let answered = false;
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) => {
        const path = String(input);
        if (/\/v1\/ae\/cards\/[^/]+\/answer$/.test(path)) {
          answered = true;
          return json({ ok: true, queue_id: "q1" });
        }
        if (path.startsWith("/v1/ae/cards/waiting")) {
          const items = answered ? after : before;
          return json({
            items,
            queued: [],
            counts: {},
            counts_by_session: { s1: items.length },
            total: items.length,
            degraded: [],
          });
        }
        return routes(input, init);
      });
      return view;
    }

    it("closes when the last of one card is answered", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [ask()], [], { s1: 1 });
      answerable(view, [ask()], []);
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const tray = within(screen.getByTestId("ae-dock-tray"));
      fireEvent.click(tray.getByRole("button", { name: /Keep \$5/ }));
      await vi.waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
    });

    it("stays open on the next card when one of three is answered", async () => {
      const three = [
        ask(),
        OWNERS,
        ask({
          id: "card_third",
          text: "Which picture source first?",
          choices: ["Pexels", "Unsplash"],
          // The list sorts newest first, so this one is older than the first by more than a clock tick.
          asked_at: Date.now() / 1000 - 700,
        }),
      ];
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, three, [], { s1: 3 });
      answerable(view, three, three.slice(1));
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const tray = within(screen.getByTestId("ae-dock-tray"));
      fireEvent.click(tray.getByRole("button", { name: /Keep \$5/ }));
      await vi.waitFor(() => expect(screen.queryByText(/What monthly picture budget/)).toBeNull());
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
      expect(screen.getByText(/Which picture source first/)).toBeTruthy();
    });

    it("closes when the last card is cleared in another tab", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [ask()], [], { s1: 1 });
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
          items: [],
          queued: [],
          counts: {},
          counts_by_session: {},
          total: 0,
          degraded: [],
        });
      });
      await vi.waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
    });

    // Review round 1, G3: the last-card watch carried one chat's count into the next.
    it("keeps another chat's tray open when the dock moves to it from a chat with a card", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [ask()], [], { s1: 1 });
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
      // The other chat's record is read already, so its track and tray stand at once.
      view.qc.setQueryData(
        aeProgressQueryKey("s2"),
        view.qc.getQueryData(aeProgressQueryKey("s1")),
      );
      view.showChat("s2");
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
    });

    // Review round 1, G3: a refused answer is not the last card leaving.
    it("stays open when the server refuses the answer and the card comes back", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [ask()], [], { s1: 1 });
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
        /\/v1\/ae\/cards\/[^/]+\/answer$/.test(String(input))
          ? json({ error: { message: "This card was closed" } }, 409)
          : routes(input, init),
      );
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const tray = within(screen.getByTestId("ae-dock-tray"));
      fireEvent.click(tray.getByRole("button", { name: /Keep \$5/ }));
      await vi.waitFor(() =>
        expect(view.qc.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)?.items).toHaveLength(1),
      );
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
      expect(screen.getByText(/What monthly picture budget/)).toBeTruthy();
    });

    // Review round 1, C3: the count left out this chat's own plan steps the tray lists.
    it("stays open on this chat's own step after its question is answered", async () => {
      const view = renderWithQuestions(AE_PROGRESS_PLAN_SAMPLE, [ask()], [], { s1: 2 });
      answerable(view, [ask()], []);
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const tray = within(screen.getByTestId("ae-dock-tray"));
      expect(within(tray.getByTestId("ae-questions")).getByTestId("ae-q-steps")).toBeTruthy();
      fireEvent.click(tray.getByRole("button", { name: /Keep \$5/ }));
      await vi.waitFor(() => expect(screen.queryByText(/What monthly picture budget/)).toBeNull());
      const after = within(screen.getByTestId("ae-dock-tray"));
      expect(after.getAllByTestId("ae-progress-move").length).toBeGreaterThan(0);
    });

    // Review round 1, C1: a step marked done came back from the record as open, Done and all.
    it("C1: drops a step marked done from the list at once, and closes after the last", async () => {
      renderWithQuestions(AE_PROGRESS_PLAN_SAMPLE, [], [], { s1: 2 });
      const routes = vi.mocked(authenticatedFetch).getMockImplementation()!;
      vi.mocked(authenticatedFetch).mockImplementation((input, init) =>
        String(input).endsWith("/v1/ae/steps/dismiss") && init?.method === "POST"
          ? json({ ok: true, queue_id: "q2" })
          : routes(input, init),
      );
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      const moves = () =>
        within(screen.getByTestId("ae-progress-your-move")).queryAllByTestId("ae-progress-move");
      expect(moves()).toHaveLength(2);
      fireEvent.click(within(moves()[0]!).getByTestId("ae-row-done"));
      await vi.waitFor(() => expect(moves()).toHaveLength(1));
      fireEvent.click(within(moves()[0]!).getByTestId("ae-row-done"));
      await vi.waitFor(() => expect(screen.queryByTestId("ae-dock-tray")).toBeNull());
    });

    it("leaves a timeline opened with no cards open when the list is read again", async () => {
      const view = renderWithQuestions(AE_PROGRESS_SAMPLE, [], [], {});
      pressQuietly(await screen.findByTestId("ae-progress-track"));
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
      act(() => {
        view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
          items: [],
          queued: [],
          counts: {},
          counts_by_session: {},
          total: 0,
          degraded: [],
        });
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTestId("ae-dock-tray")).toBeTruthy();
    });
  });

  it("opens the tray on the questions and the chat's steps, the Timeline fold after them", async () => {
    // The two cards and the step s17 no card covers: the server counts 3 for this chat.
    renderWithQuestions(PLAN_WITH_CARD, [ask(), OWNERS], [], { s1: 3 });
    await screen.findByTestId("ae-progress-left");
    const track = screen.getByTestId("ae-progress-track");
    expect(within(track).getByTestId("ae-progress-on-you")).toHaveTextContent("3 on you");
    pressQuietly(track);
    const tray = within(screen.getByTestId("ae-dock-tray"));
    const questions = tray.getByTestId("ae-questions");
    const heading = tray.getByRole("heading", { level: 2, name: /^Timeline/ });
    expect(questions.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(within(questions).getByTestId("ae-q-card")).toHaveAttribute("data-item", "card_budget");
    // The budget step shows as its card only; the step with no card joins the list.
    const rows = within(questions).getAllByTestId("ae-q-row");
    expect(rows.map((one) => one.dataset.item)).toEqual(["card_owners"]);
    expect(rows[0]).toHaveTextContent(/^TASKAdd two CODEOWNERS/);
    const steps = within(questions).getByTestId("ae-q-steps");
    expect(
      within(steps)
        .getAllByTestId("ae-row-text")
        .map((one) => one.textContent),
    ).toEqual([expect.stringMatching(/^Send the Find the Others reply/)]);
    expect(within(questions).queryByText(/Vote on Follow/)).toBeNull();
    expect(tray.queryByTestId("ae-progress-your-move")).toBeNull();
    // Nothing in the cards submits the message box around the dock.
    expectNoSubmitButtons();
    const reply = within(questions).getByTestId("ae-q-reply");
    fireEvent.change(reply, { target: { value: "on it" } });
    composerSubmit.mockClear();
    fireEvent.keyDown(reply, { key: "Enter" });
    expect(composerSubmit).not.toHaveBeenCalled();
  });

  it("with no progress record, the track is the pill and the tray holds the questions only", async () => {
    renderWithQuestions(null, [ask(), OWNERS]);
    const track = await screen.findByTestId("ae-progress-track");
    expect(track).toHaveTextContent(/^2 on you$/);
    expect(screen.getByTestId("ae-timeline-caret")).toBeTruthy();
    pressQuietly(track);
    const tray = within(screen.getByTestId("ae-dock-tray"));
    const sheet = tray.getByRole("region", { name: "Your questions" });
    expect(within(sheet).getByTestId("ae-questions")).toBeTruthy();
    expect(within(sheet).queryByRole("heading", { name: "Timeline" })).toBeNull();
    expect(within(sheet).queryByTestId("ae-progress-your-move")).toBeNull();
    expect(within(sheet).queryAllByTestId("ae-progress-ask")).toEqual([]);
  });

  it("with no progress record, keeps the tray open on a card answered elsewhere until Dismiss", async () => {
    const view = renderWithQuestions(null, [ask()]);
    pressQuietly(await screen.findByTestId("ae-progress-track"));
    const tray = within(screen.getByTestId("ae-dock-tray"));
    fireEvent.change(tray.getByTestId("ae-q-reply"), { target: { value: "half typed" } });
    // The refetch drops the card under a typed reply: it stays readable in the open tray.
    act(() => {
      view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
        items: [],
        counts: {},
        total: 0,
        degraded: [],
      });
    });
    // Dismiss shows only once the list has dropped the card.
    const dismiss = await screen.findByTestId("ae-q-dismiss");
    const still = within(screen.getByTestId("ae-dock-tray"));
    expect(still.getByTestId("ae-q-note")).toHaveTextContent("Answered elsewhere");
    expect(still.getByText("Waiting on you · 1")).toBeTruthy();
    pressQuietly(dismiss);
    await waitFor(() => expect(screen.queryByTestId("ae-action-dock")).toBeNull());
  });

  it("with no progress record, closing the tray on a kept card leaves no empty bar", async () => {
    const view = renderWithQuestions(null, [ask()]);
    pressQuietly(await screen.findByTestId("ae-progress-track"));
    const tray = within(screen.getByTestId("ae-dock-tray"));
    fireEvent.change(tray.getByTestId("ae-q-reply"), { target: { value: "half typed" } });
    act(() => {
      view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
        items: [],
        counts: {},
        total: 0,
        degraded: [],
      });
    });
    await screen.findByTestId("ae-q-dismiss");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("ae-action-dock")).toBeNull());
    expect(screen.queryByTestId("ae-progress-track")).toBeNull();
  });

  const ELSEWHERE = ask({ session_id: "s2", session_title: "Drizzle collector" });

  const stopped = (session_id: string, text: string) =>
    ask({ id: `stopped:${session_id}`, kind: "stopped", text, choices: [], session_id });
  const OWN_STOPPED = stopped("s1", "This build stopped on you");
  const OWN_STEP = ask({
    id: "step:s1:s9",
    kind: "task",
    text: "Send the venue reply",
    choices: [],
    step_id: "s9",
  });
  const OTHER_STOPPED = stopped("s2", "Notes builder stopped on you");

  it("opens a chat's own stopped and step lines with no pane, and nothing of another chat's", async () => {
    renderWithQuestions(null, [OWN_STOPPED, OWN_STEP, OTHER_STOPPED, ELSEWHERE]);
    const track = await screen.findByTestId("ae-progress-track");
    expect(track).toHaveTextContent(/^2 on you$/);
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
    pressQuietly(track);
    const tray = within(screen.getByTestId("ae-dock-tray"));
    const box = within(tray.getByTestId("ae-progress-your-move"));
    expect(box.getAllByTestId("ae-progress-move").map((row) => row.dataset.item)).toEqual([
      "stopped:s1",
      "step:s1:s9",
    ]);
    expect(tray.queryByText(/Notes builder|monthly picture budget/)).toBeNull();
  });

  it("draws no pill and no dock for another chat's questions", async () => {
    const view = renderWithQuestions(null, [OWN_STOPPED, ELSEWHERE]);
    // The track proves the list reached the dock, so the absences below mean something.
    await screen.findByTestId("ae-progress-track");
    act(() => {
      view.qc.setQueryData(AE_WAITING_QUERY_KEY, {
        items: [ELSEWHERE],
        counts: {},
        total: 1,
        degraded: [],
      });
    });
    await waitFor(() => expect(screen.queryByTestId("ae-action-dock")).toBeNull());
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
  });

  it("shows only the Your move pill in the master chat, opening the inbox", async () => {
    const view = renderWithQuestions(null, [ELSEWHERE]);
    act(() => {
      view.qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, {
        sessionId: "s1",
        waiting: 1,
        unseen: false,
      });
    });
    const pill = await screen.findByTestId("ae-your-move-pill");
    expect(pill).toHaveTextContent(/^Your move · 1$/);
    expect(screen.queryByTestId("ae-progress-track")).toBeNull();
    expect(screen.queryByTestId("ae-dock-row")).toBeNull();
    expect(screen.queryByTestId("ae-timeline-caret")).toBeNull();
    pressQuietly(pill);
    const tray = within(screen.getByTestId("ae-dock-tray"));
    const inbox = tray.getByTestId("ae-progress-your-move");
    expect(within(inbox).getByTestId("ae-progress-move")).toHaveAttribute(
      "data-item",
      "card_budget",
    );
    expect(within(inbox).queryByTestId("ae-questions")).toBeNull();
    expect(pill).toHaveAttribute("aria-expanded", "true");
  });

  it.each([
    ["alone", [], "ae-progress-track"],
    ["beside the pill's rows", [ELSEWHERE], "ae-your-move-pill"],
  ])(
    "a press held in another chat is in reach in the master chat, %s",
    async (_name, rest, opener) => {
      const view = renderWithQuestions(null, [aeKeptItemSample("s2") as AeWaitingItem, ...rest]);
      act(() => {
        view.qc.setQueryData(AE_MASTER_CHAT_QUERY_KEY, {
          sessionId: "s1",
          waiting: 1,
          unseen: false,
        });
      });
      pressQuietly(await screen.findByTestId(opener));
      expect(await screen.findByTestId("ae-kept-take-back")).toBeEnabled();
    },
  );

  it("draws nothing when nothing waits anywhere", async () => {
    renderWithQuestions(null, []);
    await waitFor(() => expect(vi.mocked(authenticatedFetch)).toHaveBeenCalled());
    expect(screen.queryByTestId("ae-your-move-pill")).toBeNull();
    expect(screen.queryByTestId("ae-action-dock")).toBeNull();
  });
});
