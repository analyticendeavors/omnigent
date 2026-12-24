// Two messages sent close together can commit in the other order. Each must still be drawn once,
// with its own words, whatever the order of the answers and receipts (omnigent-ae, 2026-12-23).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import {
  BubbleView,
  bubbleKey,
  buildPendingBubbles,
  mergePendingBubbles,
} from "@/components/chat/chatBubbleParts";
import { buildBubbles } from "@/lib/renderItems";
import { ForkDialogContextProvider } from "@/shell/ForkDialogContext";
import { handleSessionEvent, useChatStore } from "./chatStore";

// The same length, so the markdown renderer sees each word at the same place.
const content = (n: number) => [{ type: "input_text" as const, text: `Fix PR #${n} now.` }];

function Page() {
  const blocks = useChatStore((s) => s.blocks);
  const pending = useChatStore((s) => s.pendingUserMessages);
  const bubbles = mergePendingBubbles(
    buildBubbles(blocks, null),
    buildPendingBubbles(pending, null),
  );
  return (
    <ol>
      {bubbles.map((bubble) => (
        <li key={bubbleKey(bubble)}>
          <BubbleView bubble={bubble} />
        </li>
      ))}
    </ol>
  );
}

const answer = (n: number) =>
  useChatStore.setState((s) => ({
    pendingUserMessages: s.pendingUserMessages.map((p) =>
      p.tempId === `t${n}` ? { ...p, posted: true, pendingId: `pending_${n}` } : p,
    ),
  }));

const receipt = (n: number, named: boolean) =>
  handleSessionEvent({
    type: "session_input_consumed",
    itemId: `item_${n}`,
    itemType: "message",
    ...(named ? { clearedPendingId: `pending_${n}`, clearedStableId: `st${n}` } : {}),
    data: { role: "user", content: content(n) },
  });

function orders<T>(steps: T[]): T[][] {
  if (steps.length === 0) return [[]];
  return steps.flatMap((step, i) =>
    orders([...steps.slice(0, i), ...steps.slice(i + 1)]).map((rest) => [step, ...rest]),
  );
}

afterEach(cleanup);

describe("two sends whose receipts come in any order", () => {
  for (const named of [true, false]) {
    it(`draws each once with its own words, receipts ${named ? "named" : "unnamed"}`, () => {
      for (const order of orders(["answer 1", "answer 2", "receipt 1", "receipt 2"])) {
        useChatStore.setState({
          conversationId: "conv",
          blocks: [],
          aeReceipts: [],
          settledShellInputs: [],
          isNativeTerminalSession: true,
          pendingUserMessages: [1, 2].map((n) => ({
            tempId: `t${n}`,
            stableId: `st${n}`,
            content: content(n),
            createdAtS: 1,
          })),
        });
        const view = render(
          <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter>
              <ForkDialogContextProvider value={{ open: () => {} } as never}>
                <Page />
              </ForkDialogContextProvider>
            </MemoryRouter>
          </QueryClientProvider>,
        );
        for (const step of order) {
          const n = Number(step.at(-1));
          act(() => (step.startsWith("answer") ? answer(n) : receipt(n, named)));
        }
        const drawn = [...view.container.querySelectorAll("li")].map(
          (li) => /#(\d)/.exec(li.textContent ?? "")?.[1],
        );
        const committed = order.filter((s) => s.startsWith("receipt")).map((s) => s.at(-1));
        expect(drawn, order.join(", ")).toEqual(committed);
        view.unmount();
      }
    });
  }
});
