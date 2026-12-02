import type { Meta, StoryObj } from "@storybook/react-vite";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
import { StoryQueryRouter } from "@/storybook/StoryProviders";
import { AskUserQuestionForm } from "./AskUserQuestionForm";

// Storybook has no app shell, so this frame binds the card keys the way AppShell does and
// records what the form sent on `window.__sent`, for the browser check.
declare global {
  interface Window {
    __sent?: string[];
  }
}

function KeysFrame({ children }: { children: React.ReactNode }) {
  useAeCardKeys();
  return (
    <div data-ae-question="story" className="w-[min(100vw,48rem)] p-4">
      {children}
    </div>
  );
}

const meta = {
  title: "Components/Blocks/AeCardKeys",
  component: AskUserQuestionForm,
  decorators: [
    (Story) => (
      <StoryQueryRouter>
        <KeysFrame>
          <Story />
        </KeysFrame>
      </StoryQueryRouter>
    ),
  ],
  args: {
    onSubmit: (answers) => {
      (window.__sent ??= []).push(JSON.stringify(answers));
    },
    onReject: () => {
      (window.__sent ??= []).push("cancel");
    },
  },
} satisfies Meta<typeof AskUserQuestionForm>;

export default meta;
type Story = StoryObj<typeof meta>;

const ask = (details: boolean): Story["args"] => ({
  questions: [
    {
      id: "fix",
      question: "How should the load handle the renamed column?",
      header: "Fix",
      multiSelect: false,
      options: [
        {
          label: "Rename the column (Recommended)",
          description: details
            ? "Rename region to area in the loader.\n\n- **load_sales.py**: read `area`"
            : "Rename region to area.",
        },
        { label: "Skip the sheet", description: "Drop the second sheet from the load." },
        { label: "Stop the load", description: "Leave last night's data in place." },
        { label: "Ask me later", description: "Hold the load until someone decides." },
      ],
    },
  ],
});

/** One tap: a number key sends that choice. */
export const KeysOneTap: Story = { args: ask(false) };

/** Details: a number key picks, Enter sends. */
export const KeysWithDetails: Story = { args: ask(true) };
