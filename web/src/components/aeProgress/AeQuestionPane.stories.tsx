import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { AeActionDock } from "@/components/AeActionDock";
import { ComposerWorkspaceBar } from "@/components/composer/ComposerControls";
import { useAePublishDockQuestions } from "@/hooks/useAeActionDockItems";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import type { ElicitationBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";
import {
  AE_PROGRESS_PLAN_NOW_MS,
  AE_PROGRESS_PLAN_SAMPLE,
  AE_PROGRESS_SAMPLE,
} from "./aeProgressSample";

// The open pane with this chat's questions first: the bar's pill counts them, and the tray
// opens on the newest card with the rest as rows, above the timeline.

const SESSION = "conv_question_story";
const at = (minutesAgo: number) => AE_PROGRESS_PLAN_NOW_MS / 1000 - minutesAgo * 60;

const BUDGET: AeWaitingItem = {
  id: "card_budget",
  kind: "decide",
  text: "What monthly picture budget? 247 calendar events wait for a picture, 4 a day (about 62 days). December spend is $0.21 of the $5 picture budget.",
  choices: ["$10 a month", "$20 a month", "Keep $5"],
  pictures: [],
  session_id: SESSION,
  session_title: "Drizzle List",
  asked_at: at(20),
  url: `/c/${SESSION}?message=resp_1`,
};
const OWNERS: AeWaitingItem = {
  ...BUDGET,
  id: "card_owners",
  kind: "task",
  text: "Add two CODEOWNERS lines for the picture pin tests",
  choices: [],
  asked_at: at(80),
  url: `/c/${SESSION}?message=resp_2`,
};

/** The budget card with what each choice does, and words on file for Explain more. */
const BUDGET_DETAILED: AeWaitingItem = {
  ...BUDGET,
  choice_details: [
    "Covers the 247 waiting events in about 25 days",
    "Clears the backlog in about 12 days",
    "Keeps the 62 day wait",
  ],
  more: "Pictures cost about $0.04 each. At $5 the backlog drains at 4 a day.\n\nThe calendar shows a grey tile until an event has its picture.",
};
const VOTE_HERE: AeWaitingItem = {
  ...BUDGET,
  id: "card_nav_vote",
  kind: "vote",
  text: "Vote on holiday navigation: two layouts on the page",
  choices: [],
  page: "/srv/pages/holiday-nav.html",
  tag: "holiday-nav",
  asked_at: at(35),
};
const RUN_HERE: AeWaitingItem = {
  ...BUDGET,
  id: "card_everout_run",
  kind: "run",
  text: "Run the EverOut list on desktop and paste what it finds",
  choices: [],
  more: "Open EverOut, filter to Jan 16 to 18, and list every event with its venue.",
  asked_at: at(50),
};
/** Other chats' items: the quiet chat's pill counts them and the inbox groups them. */
const ELSEWHERE: AeWaitingItem[] = [
  {
    ...VOTE_HERE,
    id: "card_other_vote",
    session_id: "conv_search",
    session_title: "Drizzle search build",
    session_stopped: true,
    asked_at: at(12),
  },
  {
    ...RUN_HERE,
    id: "card_other_run",
    session_id: "conv_collector",
    session_title: "Drizzle collector",
    asked_at: at(40),
  },
  {
    ...OWNERS,
    id: "step:conv_collector:s4",
    text: "Answer the coverage cards",
    session_id: "conv_collector",
    session_title: "Drizzle collector",
    step_id: "s4",
    asked_at: at(90),
  },
];

const LAYOUT_PICS = ["holiday-grid", "holiday-hero", "holiday-list"].map((name) => ({
  path: `/srv/out/${name}.png`,
  session_id: SESSION,
}));
/** A decision with a picture on each choice and the asker's recommended pick. */
const LAYOUT: AeWaitingItem = {
  ...BUDGET,
  id: "card_layout",
  text: "Which holiday page layout should ship first?",
  choices: ["Grid of events", "Hero with three picks", "Plain list by day"],
  choice_details: [
    "Shows 12 events above the fold",
    "Leads with the three best events tonight",
    "Fastest to read on a phone",
  ],
  choice_pictures: LAYOUT_PICS,
  recommended: 1,
  asked_at: at(5),
  url: `/c/${SESSION}?message=resp_0`,
};
/** Pictures that do not line up with the choices: a numbered strip. */
const STRIP: AeWaitingItem = {
  ...BUDGET,
  id: "card_strip",
  text: "Which of these header crops reads best? Say the number.",
  choices: ["1", "2", "3", "4"],
  pictures: ["crop-a", "crop-b", "crop-c", "crop-d"].map((name) => ({
    path: `/srv/out/${name}.png`,
    session_id: SESSION,
  })),
  asked_at: at(6),
};
/** A decision from another chat, with every choice and a recommended one on its mini card. */
const ELSEWHERE_DECIDE: AeWaitingItem = {
  ...BUDGET,
  id: "card_other_decide",
  text: "Keep the 31 events the collector could not date, or drop them from the feed?",
  choices: ["Keep them undated", "Drop them", "Ask me per venue"],
  recommended: 0,
  session_id: "conv_collector",
  session_title: "Drizzle collector",
  asked_at: at(25),
};

/** A drawn stand-in for a picture file: a page layout mock in its own colour. */
function mockPicture(path: string): string {
  const name = path.split("/").pop()!.replace(".png", "");
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 600;
  const g = canvas.getContext("2d")!;
  g.fillStyle = `hsl(${hue} 35% 18%)`;
  g.fillRect(0, 0, 960, 600);
  g.fillStyle = `hsl(${hue} 60% 55%)`;
  g.fillRect(40, 36, 880, 70);
  g.fillStyle = `hsl(${hue} 30% 30%)`;
  const cols = name.endsWith("grid") ? 4 : name.endsWith("hero") ? 3 : 1;
  for (let r = 0; r < (cols === 1 ? 6 : 3); r++) {
    for (let c = 0; c < cols; c++) {
      const w = (880 - (cols - 1) * 20) / cols;
      const h = cols === 1 ? 56 : name.endsWith("hero") && r === 0 ? 200 : 120;
      g.fillRect(40 + c * (w + 20), 130 + r * (h + 20), w, h);
    }
  }
  g.fillStyle = "#f1f1f3";
  g.font = "bold 44px sans-serif";
  g.fillText(name, 60, 84);
  return canvas.toDataURL("image/png").split(",")[1]!;
}

/** The evening plan, its first reachable user step waiting on the budget card, plus notes. */
const PLAN_WITH_CARD = {
  ...AE_PROGRESS_PLAN_SAMPLE,
  asks: AE_PROGRESS_PLAN_SAMPLE.asks.map((ask) => ({
    ...ask,
    message_id: ask.id === "r6" ? "item_reply" : ask.message_id,
    checkpoints: ask.checkpoints.map((step) =>
      step.id === "s11" ? { ...step, card_id: "card_budget" } : step,
    ),
  })),
  unplaced: AE_PROGRESS_SAMPLE.unplaced,
};

const POPUP: ElicitationBlock = {
  type: "elicitation",
  ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "r", itemId: null },
  elicitationId: "elic_slots",
  message:
    "ae_slot_cap: Slots full: 4 of 4 taken. Run this as the 5th? 1. Sample chat one (next: sort the results by date) 2. Sample chat two (elapsed 5h 10m) 3. Sample chat three (elapsed 1h 20m) 4. Sample chat four (elapsed 15m) To park one instead, the longest running: Sample chat one or Sample chat two. Accept to run it as overflow, or decline, then park one in the Parking Lot or flip one to review.",
  phase: "request",
  policyName: "ae_slot_cap",
  contentPreview: "",
  requestedSchema: {},
  status: "pending",
  response: null,
};
const QUESTION_POPUP: ElicitationBlock = {
  ...POPUP,
  elicitationId: "elic_question",
  message: "Claude wants to call **AskUserQuestion**",
  phase: "pre_tool_use",
  policyName: "claude_native_permission",
  askUserQuestion: {
    questions: [
      {
        question: "Merge the calendar fix now?",
        header: "Merge",
        multiSelect: false,
        options: [
          { label: "Merge it", description: "Goes live with the next release" },
          { label: "Hold", description: "Stays open until you say" },
        ],
      },
    ],
  },
};
/** A look card on a pull request, and that pull request as the server reads it. */
const LOOK_SHA = "0123456789abcdef0123456789abcdef01234567";
const LOOK: AeWaitingItem = {
  ...BUDGET,
  id: "card_look",
  kind: "look",
  text: "Look at the new menu before it merges",
  choices: [],
  pictures: [{ path: "/srv/out/menu.png", session_id: SESSION }],
  asked_at: at(6),
  merge_pr: { repo: "acme/widgets", number: 42, sha: LOOK_SHA, title: "Rework the widget menu" },
};
const LOOK_PR_CARD = {
  repo: "acme/widgets",
  number: 42,
  title: "Rework the widget menu",
  url: "https://github.com/acme/widgets/pull/42",
  state: "open",
  draft: false,
  head_sha: LOOK_SHA,
  head_ref: "menu",
  base_ref: "main",
  ci: { state: "passing", passing: 6, total: 6, failing: 0, pending: 0 },
  mergeable: { state: "clean" },
  review: { state: "none" },
  merge: { allowed: true, reason: null, methods: ["squash"], default_method: "squash" },
};

const NO_POPUPS: ElicitationBlock[] = [];
const NO_CODEX: { itemId: string; questions: { title: string }[] }[] = [];

interface FrameProps {
  /** What the progress route answers; none is a chat with no record. */
  answer: object | null;
  questions: AeWaitingItem[];
  open: boolean;
  /** Drawn as the chat page draws it: header on top, the dock and message box in a form. */
  page?: boolean;
  /** Prompts that pause the chat. */
  popups?: ElicitationBlock[];
  /** Answers the server holds until the chat is free. */
  queued?: AeWaitingItem[];
}

function Frame({ answer, questions, open, page = false, popups = NO_POPUPS, queued }: FrameProps) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    Date.now = () => AE_PROGRESS_PLAN_NOW_MS;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/filesystem/") && url.includes(".png")) {
        const path = decodeURIComponent(url.split("/filesystem/")[1]!.split("?")[0]!);
        const content = mockPicture(path);
        return Response.json({
          object: "session.environment.filesystem.file_content",
          path,
          content_type: "image/png",
          encoding: "base64",
          content,
          bytes: content.length,
        });
      }
      if (url.endsWith("/v1/ae/prs/acme/widgets/42")) return Response.json(LOOK_PR_CARD);
      if (url.includes("/progress") && !url.endsWith("/seen") && answer) {
        return Response.json(answer);
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved.fetch(input, init);
    };
    useChatStore.setState({ conversationId: SESSION, blocks: popups });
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
  useAePublishDockQuestions(SESSION, popups, NO_CODEX);
  const [client] = useState(() => {
    const made = new QueryClient();
    made.setQueryData(AE_WAITING_QUERY_KEY, {
      items: questions,
      counts: {},
      total: questions.length,
      degraded: [],
      queued: queued ?? [],
    });
    return made;
  });
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(
      () =>
        document
          .querySelector<HTMLElement>(
            '[data-testid="ae-progress-track"], [data-testid="ae-your-move-pill"]',
          )
          ?.click(),
      1200,
    );
    return () => clearTimeout(timer);
  }, [open]);
  const bar = (
    <MemoryRouter>
      <ComposerWorkspaceBar data-testid="composer-workspace-controls">
        <AeActionDock sessionId={SESSION} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <span aria-hidden className="size-4 rounded-full border-2 border-muted-foreground" />
        </div>
      </ComposerWorkspaceBar>
    </MemoryRouter>
  );
  if (page) {
    return (
      <QueryClientProvider client={client}>
        <div className="fixed inset-0 flex flex-col bg-background">
          <header className="chat-header absolute inset-x-0 top-0 z-30 flex h-14 items-center px-4 text-base md:h-12">
            Drizzle List
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto px-6 pt-16 text-sm text-muted-foreground">
            <p>Checked the queue: three builds are on their final test runs.</p>
            <p>The holiday template and the event dates build both have commits in.</p>
          </div>
          <form className="relative px-6 pb-5" onSubmit={(event) => event.preventDefault()}>
            <div className="mx-auto w-full max-w-[44rem]">{bar}</div>
            <div
              data-composer-card=""
              className="mx-auto w-full max-w-[44rem] rounded-2xl border border-border bg-card px-3 pt-3 pb-8"
            >
              <textarea
                aria-label="Message"
                className="w-full resize-none bg-transparent text-sm outline-none"
                placeholder="Send a follow-up"
              />
            </div>
          </form>
        </div>
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={client}>
      <div className="flex h-[820px] w-[min(520px,100vw-2rem)] flex-col justify-end">
        {bar}
        <div className="relative rounded-2xl border border-border bg-card px-3 pt-3 pb-8 text-sm text-muted-foreground">
          Send a follow-up
        </div>
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "AE/Question pane",
  component: Frame,
  args: { answer: PLAN_WITH_CARD, questions: [BUDGET, OWNERS], open: false },
} satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
export const Open: Story = { args: { open: true } };
export const NoRecordClosed: Story = { args: { answer: null } };
export const NoRecordOpen: Story = { args: { answer: null, open: true } };
/** The chat page: the open pane fits what it holds, the message box stays under it. */
export const PageClosed: Story = { args: { page: true }, parameters: { layout: "fullscreen" } };
export const PageOpen: Story = {
  args: { page: true, open: true },
  parameters: { layout: "fullscreen" },
};
/** Choice tiles with what each does, the vote and desktop run cards below. */
export const ChoiceTilesOpen: Story = {
  args: { answer: null, questions: [BUDGET_DETAILED, VOTE_HERE, RUN_HERE], open: true },
};
/** A desktop run card shows its prompt, read-only, above Copy prompt. */
export const RunPromptOpen: Story = {
  args: { answer: null, questions: [RUN_HERE], open: true },
};
/** A chat with nothing of its own: only the Your move pill for the other chats. */
export const QuietChatPill: Story = { args: { answer: null, questions: ELSEWHERE } };
/** The pill opens the tray at the inbox, grouped by chat, the stopped chat first. */
export const QuietChatInbox: Story = {
  args: { answer: null, questions: ELSEWHERE, open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** One list: the newest question open with a picture on each choice, then the other question
 * and this chat's steps as rows, the timeline folded to one line under them. */
export const OneListPictures: Story = {
  args: { questions: [LAYOUT, BUDGET, OWNERS], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** Plain pictures that do not line up with the choices, as a numbered strip. */
export const PictureStrip: Story = {
  args: { answer: null, questions: [STRIP], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** The inbox as mini cards: every choice, the recommended one pink, time, clear and Jump. */
export const InboxMiniCards: Story = {
  args: { answer: null, questions: [...ELSEWHERE, ELSEWHERE_DECIDE], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** Vote and run cards with one reply box each. */
export const OneReplyBox: Story = {
  args: { answer: null, questions: [VOTE_HERE, RUN_HERE], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** Three plain tiles with a line each, on the chat page: one, two or three across by card width. */
export const ChoiceTilesPage: Story = {
  args: { answer: null, questions: [BUDGET_DETAILED, RUN_HERE], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** Two plain tiles with a line each: side by side from a 300 px card, stacked below. */
export const TwoTilesPage: Story = {
  args: {
    answer: null,
    questions: [
      {
        ...BUDGET_DETAILED,
        choices: ["$10 a month", "Keep $5"],
        choice_details: ["Covers the backlog in about 25 days", "Keeps the 62 day wait"],
      },
    ],
    open: true,
    page: true,
  },
  parameters: { layout: "fullscreen" },
};
/** A pause prompt is answered in the open list: the slots ask with its buttons, the list folded. */
export const PausedSlotsFull: Story = {
  args: { questions: [BUDGET], popups: [POPUP], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** A question that pauses the chat, answered in the open list. */
export const PausedQuestion: Story = {
  args: { questions: [BUDGET], popups: [QUESTION_POPUP], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** The pull request changes a file only the owner may merge: their own Merge, one press. */
export const LookOwnMerge: Story = {
  args: { questions: [{ ...LOOK, own_press: "justfile" }], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** The yes is in but the merge gate stopped: the card is back, with Merge and Take it back. */
export const LookMergeStopped: Story = {
  args: { questions: [{ ...LOOK, merge_stalled: true }], open: true, page: true },
  parameters: { layout: "fullscreen" },
};
/** After Looks good, merge for me: nothing on the owner, a merging row with Take it back. */
export const LookMerging: Story = {
  args: {
    answer: AE_PROGRESS_PLAN_SAMPLE,
    questions: [
      {
        ...LOOK,
        merging: true,
        pr: {
          url: LOOK_PR_CARD.url,
          repo: "acme/widgets",
          number: 42,
          title: LOOK_PR_CARD.title,
          head: LOOK_SHA,
          state: "open",
          draft: false,
          checks_passed: 4,
          checks_total: 6,
          review_recorded: true,
          yes: { at: at(1), head: LOOK_SHA, covers_look: true },
          look_approved: true,
        },
      },
    ],
    open: true,
    page: true,
  },
  parameters: { layout: "fullscreen" },
};
/** Two answers wait for the chat; Show opens their list over the chat, on a solid ground. */
export const QueuedAnswers: Story = {
  args: {
    answer: null,
    questions: [],
    queued: [
      {
        ...BUDGET,
        state: "queued",
        queue_id: "q1",
        queued_act: "answer",
        queued_line: "What monthly picture budget? $10 a month",
      },
      {
        ...OWNERS,
        state: "queued",
        queue_id: "q2",
        queued_act: "answer",
        queued_line: "Add two CODEOWNERS lines for the picture pin tests: Done",
      },
    ],
    page: true,
  },
  parameters: { layout: "fullscreen" },
};
