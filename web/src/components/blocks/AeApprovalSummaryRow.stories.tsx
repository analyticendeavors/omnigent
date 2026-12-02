import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ApprovalSummary } from "@/lib/aeApprovalSummary";
import { aeAiSummaryBody } from "@/hooks/useAeAiSummary";
import { Button } from "@/components/ui/button";
import { AeApprovalSummary } from "./AeApprovalSummary";

const meta = {
  title: "Components/Blocks/AeApprovalSummary read row",
  component: AeApprovalSummary,
  tags: ["visual-snapshot"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof AeApprovalSummary>;

export default meta;
type Story = StoryObj<typeof meta>;

const base: ApprovalSummary = {
  risk: "read",
  kind: "tool",
  text: "Read the project readme",
  source: "derived",
  code: '{"file_path":"README.md"}',
};

// The AI sentence comes from the query cache, so no server is needed.
function withAi(summary: ApprovalSummary, sentence: string | null) {
  const client = new QueryClient();
  if (sentence) client.setQueryData(["ae", "approval-summary", aeAiSummaryBody(summary)], sentence);
  return (Story: () => React.ReactElement) => (
    <QueryClientProvider client={client}>
      <div className="w-full p-2">
        <Story />
      </div>
    </QueryClientProvider>
  );
}

const rowArgs = { onApprove: () => undefined, onReject: () => undefined, actions: [] };
const extras = (
  <>
    <Button size="sm" variant="outline">
      Always allow Read
    </Button>
    <Button size="sm" variant="outline">
      Switch to auto mode
    </Button>
  </>
);

export const ToolCallBothToggles: Story = {
  decorators: [withAi(base, "Reads the project's README file.")],
  args: { ...rowArgs, summary: base, hasMore: true, extras },
};

export const LongSentence: Story = {
  decorators: [
    withAi(
      base,
      "Reads the project's README file to learn how the build, the tests and the deploy steps fit together before changing anything in the repository.",
    ),
  ],
  args: { ...rowArgs, summary: base, hasMore: true, extras },
};

// An agent-written line never asks the model, so these two stay the same in any environment.
const agentBase: ApprovalSummary = { ...base, source: "agent" };

export const NoAiSummary: Story = {
  decorators: [withAi(agentBase, null)],
  args: { ...rowArgs, summary: agentBase, hasMore: true, extras },
};

export const NoExtras: Story = {
  decorators: [withAi({ ...agentBase, code: undefined }, null)],
  args: { ...rowArgs, summary: { ...agentBase, code: undefined } },
};

const narrow = (Story: () => React.ReactElement) => (
  <div className="w-[358px]">
    <Story />
  </div>
);

// A 358 px column on a wide screen: the buttons share their own row by card width.
export const NarrowColumn: Story = {
  decorators: [narrow, withAi(base, "Reads the project's README file.")],
  args: { ...rowArgs, summary: base, hasMore: true, extras },
};

const longToken =
  "/home/user/projects/a-very-long-folder-name/another-long-folder/deep/file-name-without-breaks.tsx";
const longSummary: ApprovalSummary = { ...agentBase, text: `Read ${longToken}` };

export const LongUnbrokenValue: Story = {
  decorators: [narrow, withAi(longSummary, null)],
  args: { ...rowArgs, summary: longSummary, hasMore: true, extras },
};
