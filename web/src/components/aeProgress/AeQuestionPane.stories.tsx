import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { AeActionDock } from "@/components/AeActionDock";
import { ComposerWorkspaceBar } from "@/components/composer/ComposerControls";
import { AE_FULL_PANE_FORM_CLASS } from "@/lib/aeFullPane";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { cn } from "@/lib/utils";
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

interface FrameProps {
  /** What the progress route answers; none is a chat with no record. */
  answer: object | null;
  questions: AeWaitingItem[];
  open: boolean;
  /** Drawn as the chat page draws it: header on top, the dock and message box in a form. */
  page?: boolean;
}

function Frame({ answer, questions, open, page = false }: FrameProps) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    Date.now = () => AE_PROGRESS_PLAN_NOW_MS;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/progress") && !url.endsWith("/seen") && answer) {
        return Response.json(answer);
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved.fetch(input, init);
    };
    useChatStore.setState({ conversationId: SESSION, blocks: [] });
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
    made.setQueryData(AE_WAITING_QUERY_KEY, {
      items: questions,
      counts: {},
      total: questions.length,
      degraded: [],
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
          <form
            className={cn("relative px-6 pb-5", AE_FULL_PANE_FORM_CLASS)}
            onSubmit={(event) => event.preventDefault()}
          >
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
/** The chat page: on a phone the open pane fills it and the message box hides until Close. */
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
