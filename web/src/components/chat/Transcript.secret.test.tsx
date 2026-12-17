// The vault card and its posted line, through the real transcript (omnigent-ae, 2026-12-16).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { aeSecretSample, aeSecretSampleItem } from "@/components/aeSecret/aeSecretSample";
import { TooltipProvider } from "@/components/ui/tooltip";
import { aeOpenSecretCard, aeSecretRequestOf, aeSecretRequestsKey } from "@/lib/aeSecretRequest";
import type { MessageContentBlock, UserMessageBlock } from "@/lib/blocks";
import { FileViewerContext } from "@/shell/FileViewerContext";
import { useChatStore } from "@/store/chatStore";
import { BubbleView } from "./chatBubbleParts";
import { Transcript } from "./Transcript";

afterEach(() => {
  cleanup();
  useChatStore.setState({ conversationId: null, blocks: [] });
});

const CHAT = "conv_secret";
const LINE =
  "Secret request result (req-sample-1): stored. some-key is in the vault; read it with the usual vault command.";

function client() {
  const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  made.setQueryData(aeSecretRequestsKey(CHAT), [aeSecretRequestOf(aeSecretSample())]);
  return made;
}

it("puts the card in the chat and takes the jump a list asked for", () => {
  aeOpenSecretCard(aeSecretSampleItem());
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
  const card = screen.getByTestId("ae-secret-card");
  expect(card.closest(".chat-conversation-content")).not.toBeNull();
  expect(card).toHaveFocus();
});

const VIEWER = {
  openFile: () => {},
  openGithubTab: () => {},
  isChangedPath: () => false,
  conversationId: undefined,
  workspaceRoot: null,
  workspaceHome: null,
};

function bubble(text: string, extra: MessageContentBlock[] = []) {
  useChatStore.setState({ conversationId: CHAT });
  render(
    <QueryClientProvider client={client()}>
      <TooltipProvider>
        <FileViewerContext.Provider value={VIEWER}>
          <BubbleView
            bubble={{
              kind: "user",
              itemId: "u1",
              content: [{ type: "input_text", text }, ...extra],
            }}
          />
        </FileViewerContext.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

it("draws the posted line as the quiet row, not as something the owner typed", () => {
  bubble(LINE);
  expect(screen.getByTestId("ae-secret-ended")).toHaveTextContent("some-key is in the vault.");
  expect(screen.queryByTestId("message-bubble")).toBeNull();
});

it("leaves a line with more words after it an ordinary message", () => {
  bubble(`${LINE}\nNow use it.`);
  expect(screen.getByTestId("message-bubble")).toBeInTheDocument();
  expect(screen.queryByTestId("ae-secret-ended")).toBeNull();
});
