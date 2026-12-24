// The access card through the real transcript (omnigent-ae, 2026-12-24).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { aeAccessSample, aeAccessSampleItem } from "@/components/aeAccess/aeAccessSample";
import { TooltipProvider } from "@/components/ui/tooltip";
import { aeOpenAccessCard, aeAccessRequestOf, aeAccessRequestsKey } from "@/lib/aeAccessRequest";
import type { UserMessageBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";
import { Transcript } from "./Transcript";

afterEach(() => {
  cleanup();
  useChatStore.setState({ conversationId: null, blocks: [] });
});

const CHAT = "conv_access";

function client() {
  const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  made.setQueryData(aeAccessRequestsKey(CHAT), [aeAccessRequestOf(aeAccessSample())]);
  return made;
}

it("puts the card in the chat and takes the jump a list asked for", () => {
  aeOpenAccessCard(aeAccessSampleItem());
  const said: UserMessageBlock = {
    type: "user_message",
    ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "u1", itemId: "u1" },
    content: [{ type: "input_text", text: "Protect the main branch" }],
  };
  useChatStore.setState({ conversationId: CHAT, blocks: [said] });
  render(
    <QueryClientProvider client={client()}>
      <TooltipProvider>
        <MemoryRouter>
          <Transcript
            hostId={null}
            setConversationEl={() => {}}
            containerEl={null}
            scroller={null}
            setScroller={() => {}}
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
  const card = screen.getByTestId("ae-access-card");
  expect(card.closest(".chat-conversation-content")).not.toBeNull();
  expect(card).toHaveFocus();
});
