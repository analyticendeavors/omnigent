import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type * as BubbleParts from "@/components/chat/chatBubbleParts";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { UserMessageBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";
import { Transcript } from "./Transcript";

vi.mock("@/components/chat/chatBubbleParts", async (importOriginal) => ({
  ...(await importOriginal<typeof BubbleParts>()),
  LatestTurnSpacer: () => <div data-testid="latest-turn-spacer" />,
}));

afterEach(cleanup);

const message: UserMessageBlock = {
  type: "user_message",
  ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "u1", itemId: "u1" },
  content: [{ type: "input_text", text: "short last turn" }],
};

function renderTranscript(blocks: UserMessageBlock[]) {
  useChatStore.setState({ conversationId: "conv-short", blocks });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          <Transcript
            hostId={null}
            setConversationEl={vi.fn()}
            containerEl={null}
            scroller={null}
            setScroller={vi.fn()}
            sendScrollNonce={0}
            hasMoreHistory={false}
            loadingMoreHistory={false}
            isMobileViewport
            showsWorking={false}
            agentsError={null}
            sandboxLaunching={false}
            spacerMeasureRef={{ current: null }}
          />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { view, column: view.container.querySelector(".chat-conversation-content")! };
}

// jsdom has no layout: these pin the class contract that does the bottom alignment.
it("rests a chat with messages on the composer with nothing reserved under it", () => {
  const { view, column } = renderTranscript([message]);

  expect(view.queryByTestId("latest-turn-spacer")).toBeNull();
  expect(column.classList).toContain("min-h-full");
  expect(column.classList).toContain("justify-end");
});

it("leaves the empty new chat laid out from the top", () => {
  const { column } = renderTranscript([]);

  expect(column.classList).not.toContain("justify-end");
});
