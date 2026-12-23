import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { AeActionDock } from "@/components/AeActionDock";
import { ComposerWorkspaceBar } from "@/components/composer/ComposerControls";
import { ComposerPrLink } from "@/components/composer/ComposerPrLink";
import { ComposerWorkspaceStatus } from "@/components/composer/ComposerWorkspaceStatus";
import { parseAeProgress } from "@/lib/aeProgress";
import type { AePrCard } from "@/lib/aePrs";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { useChatStore } from "@/store/chatStore";
import { AeProgressTrack } from "./AeProgressTrack";
import {
  AE_PROGRESS_CHILD_SAMPLE,
  AE_PROGRESS_GETTING_READY_SAMPLE,
  AE_PROGRESS_LEFT_SAMPLE,
  AE_PROGRESS_LONG_ASK_SAMPLE,
  AE_PROGRESS_MERGING_NOW_MS,
  AE_PROGRESS_MERGE_ON_YOU_SAMPLE,
  AE_PROGRESS_MERGING_SAMPLE,
  AE_PROGRESS_NEEDS_YOU_SAMPLE,
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_PLAN_NOW_MS,
  AE_PROGRESS_PLAN_SAMPLE,
  AE_PROGRESS_PLAN_UNMEASURED_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS,
  AE_PROGRESS_TOMORROW_SAMPLE,
  AE_PROGRESS_TWELVE_SAMPLE,
  AE_PROGRESS_SEEN_SAMPLE,
  AE_PROGRESS_UNKNOWN_SAMPLE,
  AE_PROGRESS_WAIT_AHEAD_SAMPLE,
  aeGettingReadyItemSample,
  aeKeptItemSample,
  aeMergingItemSample,
} from "./aeProgressSample";

const SESSION = "conv_progress_story";
const OPENER = {
  timeline: "ae-progress-track",
  list: "ae-dock-caret",
  merge: "ae-dock-merge",
};
const REPO = "example/shop";

/** A green, mergeable pull request: one "ready to merge" item in the dock. */
function card(number: number): AePrCard {
  return {
    repo: REPO,
    number,
    url: `https://github.com/${REPO}/pull/${number}`,
    title: "Add a date format setting to the order export",
    state: "open",
    draft: false,
    author: null,
    head_ref: `topic-${number}`,
    base_ref: "main",
    head_sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    ci: { state: "passing", passing: 5, failing: 0, pending: 0, total: 5 },
    mergeable: { state: "clean", detail: "" },
    review: { state: "none", approvals: 0, changes_requested: 0, requested: [] },
    merge: {
      methods: ["squash", "merge"],
      default_method: "squash",
      recommended_method: "squash",
      recommended_reason: "Squash lands this change as one commit on main.",
      allowed: true,
      reason: null,
    },
  };
}

/** A pull request still a draft: a second kind of item, so the row shows a badge. */
const draft = (number: number): AePrCard => ({ ...card(number), draft: true });

interface FrameProps {
  /** What the progress route answers. */
  answer: object;
  /** The pull requests the chat has opened; each is an item in the dock. */
  prs: AePrCard[];
  open: keyof typeof OPENER | false;
  /** What the seen route answers when the timeline opens; none is a 404. */
  seen?: object;
  /** The story's clock. */
  nowMs?: number;
  /** The waiting list the sidebar polls; the dock only follows its cache. */
  waiting?: AeWaitingItem[];
}

/** The workspace bar as the chat mounts it, answered from samples at its 1:55 PM. */
function Frame({
  answer,
  prs,
  open,
  seen,
  nowMs = AE_PROGRESS_SAMPLE_NOW_MS,
  waiting,
}: FrameProps) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    Date.now = () => nowMs;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/progress/seen")) {
        return seen ? Response.json(seen) : new Response("{}", { status: 404 });
      }
      if (url.includes("/progress")) {
        return Response.json(url.includes("conv_builder") ? AE_PROGRESS_CHILD_SAMPLE : answer);
      }
      const pr = /\/v1\/ae\/prs\/[^/]+\/[^/]+\/(\d+)$/.exec(url);
      const found = pr && prs.find((one) => one.number === Number(pr[1]));
      if (found) return Response.json(found);
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved.fetch(input, init);
    };
    useChatStore.setState({
      conversationId: SESSION,
      blocks: prs.map((one, index) => ({
        type: "text_done",
        ctx: {
          agent: null,
          depth: 0,
          turn: 1,
          timestamp: 0,
          responseId: "r1",
          itemId: `m${index}`,
        },
        fullText: `Opened ${one.url}`,
        hasCodeBlocks: false,
      })),
    });
    return saved;
  });
  useEffect(
    () => () => {
      window.fetch = real.fetch;
      Date.now = real.now;
      useChatStore.setState({ conversationId: null, blocks: [] });
    },
    [real],
  );
  const [client] = useState(() => {
    const made = new QueryClient();
    made.setQueryData(["github-info", SESSION], {
      available: true,
      prs: prs.map((one) => ({ url: one.url })),
    });
    if (waiting) {
      made.setQueryData(AE_WAITING_QUERY_KEY, {
        items: waiting,
        counts: {},
        total: 0,
        degraded: [],
      });
    }
    return made;
  });
  // The trays start shut in the app, so an open story clicks its opener once it is there.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(
      () => document.querySelector<HTMLElement>(`[data-testid="${OPENER[open]}"]`)?.click(),
      1200,
    );
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <QueryClientProvider client={client}>
      <div className="flex h-[820px] w-[min(768px,100vw-2rem)] flex-col justify-end">
        {/* The timeline's "Open chat" links need a router. */}
        <MemoryRouter>
          <ComposerWorkspaceBar data-testid="composer-workspace-controls">
            <ComposerWorkspaceStatus
              workspacePath="~/repos/shop"
              worktreePath="~/repos/shop-wt/export"
              isWorktree
              branch="feat/date-format"
              branchState="branch"
              creationBranch="main"
              showWorktree
            />
            <ComposerPrLink state="ready" prCount={1} prNumber={57} onOpen={() => {}} />
            <AeActionDock sessionId={SESSION} />
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <span aria-hidden className="size-4 rounded-full border-2 border-muted-foreground" />
            </div>
          </ComposerWorkspaceBar>
        </MemoryRouter>
        <div className="relative rounded-2xl border border-border bg-card px-3 pt-3 pb-8 text-sm text-muted-foreground">
          Send a follow-up
        </div>
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "AE/Progress track",
  component: Frame,
  args: { answer: AE_PROGRESS_SAMPLE, prs: [], open: false },
} satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoRecordOneItem: Story = {
  args: { answer: AE_PROGRESS_NO_RECORD_SAMPLE, prs: [card(57)] },
};
export const NoRecordOneItemOpen: Story = {
  args: { ...NoRecordOneItem.args, open: "list" },
};
export const RecordAlone: Story = {};
export const RecordAloneOpen: Story = { args: { open: "timeline" } };
export const RecordOneItem: Story = { args: { prs: [card(57)] } };
export const RecordOneItemMerge: Story = { args: { prs: [card(57)], open: "merge" } };
export const RecordOneItemOpen: Story = { args: { prs: [card(57)], open: "timeline" } };
export const RecordThreeItems: Story = { args: { prs: [card(57), card(58), draft(59)] } };
export const RecordThreeItemsOpen: Story = {
  args: { prs: [card(57), card(58), draft(59)], open: "list" },
};
export const Unknown: Story = { args: { answer: AE_PROGRESS_UNKNOWN_SAMPLE } };
export const UnknownOpen: Story = {
  args: { answer: AE_PROGRESS_UNKNOWN_SAMPLE, open: "timeline" },
};
export const TwelveSteps: Story = { args: { answer: AE_PROGRESS_TWELVE_SAMPLE } };
export const TwelveStepsNoFinish: Story = {
  args: { answer: { ...AE_PROGRESS_TWELVE_SAMPLE, finish_at: null }, prs: [card(57)] },
};
export const Tomorrow: Story = {
  args: { answer: AE_PROGRESS_TOMORROW_SAMPLE, prs: [card(57)] },
};
export const WaitAheadOpen: Story = {
  args: { answer: AE_PROGRESS_WAIT_AHEAD_SAMPLE, open: "timeline" },
};
export const NeedsYouOpen: Story = {
  args: { answer: AE_PROGRESS_NEEDS_YOU_SAMPLE, open: "timeline" },
};

/** A long evening's chat from a newer server, with what finished since the last look. */
const PLAN = { answer: AE_PROGRESS_PLAN_SAMPLE, nowMs: AE_PROGRESS_PLAN_NOW_MS };
export const Plan: Story = { args: { ...PLAN, prs: [card(57)] } };
export const PlanOpen: Story = {
  args: { ...PLAN, seen: AE_PROGRESS_SEEN_SAMPLE, open: "timeline" },
};
export const PlanUnmeasuredOpen: Story = {
  args: { ...PLAN, answer: AE_PROGRESS_PLAN_UNMEASURED_SAMPLE, open: "timeline" },
};
export const PlanFirstLookOpen: Story = {
  args: { ...PLAN, seen: { seen_at: null, since: null }, open: "timeline" },
};
export const PlanLongAskOpen: Story = {
  args: { ...PLAN, answer: AE_PROGRESS_LONG_ASK_SAMPLE, open: "timeline" },
};

/** The track alone at a measured width: 309 px at a 1210 px window, 144 px on a phone. */
function TrackAt({ width }: { width: number }) {
  const view = parseAeProgress(AE_PROGRESS_LEFT_SAMPLE)!;
  return (
    <div style={{ width }} className="flex rounded-lg bg-card">
      <AeProgressTrack
        view={view}
        nowMs={AE_PROGRESS_PLAN_NOW_MS}
        onYou={view.plan?.onYou ?? 0}
        open={false}
        onClick={() => {}}
      />
    </div>
  );
}
export const TrackDesktop309: Story = { render: () => <TrackAt width={309} /> };
export const TrackPhone144: Story = { render: () => <TrackAt width={144} /> };
export const PlanLeft: Story = {
  args: { ...PLAN, answer: AE_PROGRESS_LEFT_SAMPLE, prs: [draft(594)] },
};
export const PlanLeftOpen: Story = { args: { ...PlanLeft.args, open: "timeline" } };

/** A merge with the owner's yes at its head: it merges on its own once its 4 checks pass. */
export const MergingOpen: Story = {
  args: {
    answer: AE_PROGRESS_MERGING_SAMPLE,
    nowMs: AE_PROGRESS_MERGING_NOW_MS,
    prs: [],
    waiting: [aeMergingItemSample(SESSION) as AeWaitingItem],
    open: "timeline",
  },
};

const pull = (repo: string, number: number, more: object = {}) =>
  aeGettingReadyItemSample(SESSION, {
    url: `https://github.com/${repo}/pull/${number}`,
    repo,
    number,
    ...more,
  }) as AeWaitingItem;

/** A merge whose checks have not all passed: one quiet line, on no one (2026-12-22). */
export const GettingReady: Story = {
  args: {
    ...MergingOpen.args,
    answer: AE_PROGRESS_GETTING_READY_SAMPLE,
    waiting: [pull("acme/site", 3325)],
  },
};
/** A press made while GitHub was over its hourly limit: held, on no one, and it can be taken back. */
export const KeptPress: Story = {
  args: { ...MergingOpen.args, waiting: [aeKeptItemSample(SESSION) as AeWaitingItem] },
};
/** A held press that came back: the quiet line says why. */
export const KeptPressEnded: Story = {
  args: {
    ...GettingReady.args,
    waiting: [pull("acme/site", 3325, { kept_ended: "changed" })],
  },
};
export const GettingReadyNone: Story = { args: { ...GettingReady.args, waiting: [] } };
/** Two of them: a long repository name, and a draft with its checks done. */
export const GettingReadyTwo: Story = {
  args: {
    ...GettingReady.args,
    waiting: [
      pull("acme/customer-portal-shared-component-library", 1204),
      pull("acme/site", 3326, { draft: true, checks_passed: 8 }),
    ],
  },
};
/** Beside a merge that is ready: the amber card and its count are as they were. */
export const GettingReadyWithOneOnYou: Story = {
  args: {
    ...GettingReady.args,
    answer: AE_PROGRESS_MERGE_ON_YOU_SAMPLE,
    waiting: [aeMergingItemSample(SESSION, false) as AeWaitingItem, pull("acme/site", 3325)],
  },
};
