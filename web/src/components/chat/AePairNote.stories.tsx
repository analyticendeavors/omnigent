import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { resetAePairNotes } from "@/lib/aePairNote";
import type { Bubble } from "@/lib/renderItems";
import { BubbleView } from "./chatBubbleParts";
import { ConversationScopeContext } from "./conversationScope";

const OTHER = "0123456789abcdef0123456789abcdef";
const note = (words: string): Bubble => ({
  kind: "user",
  itemId: `note-${words.length}`,
  content: [
    {
      type: "input_text",
      text: `Note from the chat "Release" (/c/${OTHER}), not from the user:\n\n${words}`,
    },
  ],
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A server that lists the sending chat (or not) and takes, or refuses, the Stop. */
function Server({ on, stops = true, width }: { on: boolean; stops?: boolean; width?: number }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const real = window.fetch;
    let active = on;
    resetAePairNotes();
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/v1/ae/pair-notes/stop")) {
        if (!stops) return answer({ detail: "no" }, 500);
        active = false;
        return answer({ stopped: true });
      }
      if (url.includes("/v1/ae/pair-notes")) return answer({ others: active ? [OTHER] : [] });
      return real(input, init);
    };
    setReady(true);
    return () => {
      window.fetch = real;
    };
  }, [on, stops]);
  if (!ready) return null;
  return (
    <MemoryRouter initialEntries={["/c/here"]}>
      <ConversationScopeContext.Provider value="here">
        <div style={{ width: width ?? "100%", minWidth: 0 }}>
          <BubbleView
            bubble={note(
              "The move is merged. Your files now live in packages/build. You can merge main into your branch now.",
            )}
          />
        </div>
      </ConversationScopeContext.Provider>
    </MemoryRouter>
  );
}

const meta = {
  title: "Components/Chat/AePairNote",
  component: Server,
  tags: ["visual-snapshot"],
  args: { on: true },
} satisfies Meta<typeof Server>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SentWithoutAsking: Story = {};
export const Phone: Story = { args: { width: 340 } };
export const Dock: Story = { args: { width: 300 } };
/** The pair is off: the note still names its chat, with no line under the bubble. */
export const PairOff: Story = { args: { on: false } };
export const StopFails: Story = { args: { stops: false } };
