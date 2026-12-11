import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type * as BubbleParts from "@/components/chat/chatBubbleParts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useChatStore } from "@/store/chatStore";
import { Transcript } from "./Transcript";

vi.mock("@/components/chat/chatBubbleParts", async (importOriginal) => ({
  ...(await importOriginal<typeof BubbleParts>()),
  LatestTurnSpacer: () => <div data-testid="latest-turn-spacer" />,
}));

afterEach(cleanup);

it("opens a short last turn at the bottom with nothing reserved under it", () => {
  useChatStore.setState({
    conversationId: "conv-short",
    blocks: [
      {
        type: "user_message",
        ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "u1", itemId: "u1" },
        content: [{ type: "input_text", text: "short last turn" }],
      },
    ],
  });
  const el = document.createElement("div");
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, value: 1_000 },
    clientHeight: { configurable: true, value: 500 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  });

  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          <Transcript
            hostId={null}
            setConversationEl={vi.fn()}
            containerEl={null}
            scroller={{
              el,
              state: { isAtBottom: true, escapedFromLock: false },
              stopScroll: vi.fn(),
            }}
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

  expect(view.queryByTestId("latest-turn-spacer")).toBeNull();
  // One pixel short of the maximum is where stick-to-bottom parks.
  expect(el.scrollTop).toBe(499);
});
