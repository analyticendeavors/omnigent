import type { Meta, StoryObj } from "@storybook/react-vite";
import { useAeCardKeys } from "@/hooks/useAeCardKeys";
import { StoryQueryRouter } from "@/storybook/StoryProviders";
import { summarizeApproval } from "@/lib/aeApprovalSummary";
import { AeApprovalSummary } from "./AeApprovalSummary";
import { AskUserQuestionForm } from "./AskUserQuestionForm";

// Storybook has no app shell, so this frame binds the card keys the way AppShell does and
// records what the form sent on `window.sentAnswers`, for the browser check.
declare global {
  interface Window {
    sentAnswers?: string[];
  }
}

function KeysFrame({ children }: { children: React.ReactNode }) {
  useAeCardKeys();
  return (
    <div data-ae-main-chat="" data-ae-question="story" className="w-[min(100vw,48rem)] p-4">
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
      (window.sentAnswers ??= []).push(JSON.stringify(answers));
    },
    onReject: () => {
      (window.sentAnswers ??= []).push("cancel");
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

const noop = () => undefined;

/** A question card and a destructive permission card: a digit answers the question; the permission card takes no digit. */
export const KeysQuestionAndDestructive: Story = {
  args: ask(false),
  render: (args) => {
    const summary = summarizeApproval({
      phase: "tool_call",
      contentPreview: 'Bash({"command":"rm -rf build"})',
      message: "",
      policyName: "p",
      requestedSchema: {},
    })!;
    return (
      <>
        <AskUserQuestionForm {...args} />
        <div data-ae-question="story-permission" className="mt-3">
          <AeApprovalSummary
            summary={summary}
            onApprove={() => (window.sentAnswers ??= []).push("approved")}
            onReject={noop}
            actions={[
              {
                key: "a",
                label: "Approve once",
                description: "",
                componentId: "x",
                onClick: () => (window.sentAnswers ??= []).push("approved"),
              },
              { key: "r", label: "Not now", description: "", componentId: "y", onClick: noop },
            ]}
          />
        </div>
      </>
    );
  },
};

/** Two question cards in view: page-level keys do nothing until focus is inside one card. */
export const KeysTwoQuestionCards: Story = {
  args: ask(false),
  render: (args) => (
    <>
      <AskUserQuestionForm {...args} />
      <div data-ae-question="story-second" className="mt-3">
        <AskUserQuestionForm {...args} />
      </div>
    </>
  ),
};
