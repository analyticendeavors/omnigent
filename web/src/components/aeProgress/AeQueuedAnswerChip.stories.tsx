import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { AE_WAITING_QUERY_KEY, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { QueuedMessagesStrip } from "@/pages/QueuedMessagesStrip";

// The message queue with an answer waiting in it: the row names what it answers.

const SESSION = "conv_chip_story";
const VOTE: AeWaitingItem = {
  id: "card_nav_vote",
  kind: "vote",
  text: "Holiday navigation? Two layouts on the page.",
  choices: [],
  pictures: [],
  session_id: SESSION,
  session_title: "Drizzle search build",
  asked_at: 1,
  url: `/c/${SESSION}`,
  tag: "holiday-nav",
};

function Frame() {
  const [client] = useState(() => {
    const made = new QueryClient();
    made.setQueryData(AE_WAITING_QUERY_KEY, { items: [VOTE], counts: {}, total: 1, degraded: [] });
    return made;
  });
  return (
    <QueryClientProvider client={client}>
      <div className="flex min-h-48 w-[min(680px,100vw-2rem)] items-end rounded-2xl bg-muted/30 px-4 pb-8">
        <QueuedMessagesStrip
          messages={[
            { queueId: "q_1", conversationId: SESSION, text: "Run the focused frontend test." },
            {
              queueId: "q_2",
              conversationId: SESSION,
              text: "Two rows (1B), keep the search on top (2A). [vote holiday-nav]",
            },
          ]}
          onDelete={() => undefined}
          onEdit={() => undefined}
          widthClassName="max-w-[620px]"
        />
      </div>
    </QueryClientProvider>
  );
}

const meta = { title: "AE/Queued answer chip", component: Frame } satisfies Meta<typeof Frame>;
export default meta;
export const AnswerInQueue: StoryObj<typeof meta> = {};
