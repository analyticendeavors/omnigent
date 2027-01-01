import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { AE_PAIR_ALLOW_VALUE } from "@/lib/aePairAllow";
import { ApprovalCard } from "./ApprovalCard";

const meta = {
  title: "Components/Blocks/ApprovalCard",
  component: ApprovalCard,
  tags: ["visual-snapshot"],
  args: {
    elicitationId: "elicitation-story",
    requestedSchema: {},
    status: "pending",
    response: null,
    onSubmit: () => undefined,
  },
} satisfies Meta<typeof ApprovalCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const PolicyApproval: Story = {
  args: {
    message: "Allow the agent to remove the generated cache directory?",
    phase: "tool_call",
    policyName: "approve_shell_commands",
    contentPreview: 'Bash({"command":"rm -rf .cache/generated"})',
  },
};

export const DestructiveLongCommand: Story = {
  args: {
    message: "Claude wants to call **Bash**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: `Bash(${JSON.stringify({
      command:
        'S=/tmp/scratch/skip2; rm -rf $S/fr2 $S/prof2; mkdir -p $S/fr2 $S/prof2; time node scripts/render_motion.mjs --chrome-command \'["chrome", "--no-sandbox", "--headless"]\' --out $S/fr2 --profile $S/prof2 --frames 120 --width 1080 --height 1920',
      description: "Run the frame capture straight from the shell to see its real behaviour",
    })})`,
  },
};

/** A chain with two kinds of destructive command: the folded line leads with both, a tag each. */
export const DestructiveChain: Story = {
  args: {
    message: "Claude wants to call **Bash**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: `Bash(${JSON.stringify({
      command:
        "cd ~/repos/site && git fetch origin && git reset --hard origin/main && rm -rf dist .cache && git push --force origin main",
      description: "Reset the site to main and republish",
    })})`,
  },
};

export const NativeEditPermission: Story = {
  args: {
    message: "Claude wants to update the authentication callback.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Edit({"file_path":"src/auth/callback.ts"})',
    allowAllEdits: true,
  },
};

export const AutoModePermission: Story = {
  args: {
    message: "Claude wants to run the project tests.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    allowAutoMode: true,
    rememberScope: { tool: "Bash" },
  },
};

export const CodexPersistChoices: Story = {
  args: {
    message: "Codex wants to call a tool.",
    phase: "pre_tool_use",
    policyName: "codex_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    codexPersistModes: ["session", "always"],
  },
};

export const RememberWebDomain: Story = {
  args: {
    message: "Claude wants to fetch the Storybook documentation.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'WebFetch({"url":"https://storybook.js.org/docs"})',
    rememberScope: { tool: "WebFetch", host: "storybook.js.org" },
  },
};

export const RememberLongToolName: Story = {
  args: {
    message: "Claude wants to set the session's status.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'mcp__ae__omni_set_status({"status":"working"})',
    rememberScope: { tool: "mcp__ae__omni_set_status" },
  },
};

export const CodexCommand: Story = {
  args: {
    message: "Codex wants to run the focused frontend checks.",
    phase: "codex_command_approval",
    policyName: "codex_native_command_approval",
    contentPreview: "",
    codexCommand: {
      command: "pnpm --filter web run type-check",
      cwd: "/workspace/omnigent",
      reason: "Verify the new component stories compile.",
      execPolicyAmendment: ["pnpm", "--filter", "web"],
    },
  },
};

export const SubmittedAnswers: Story = {
  args: {
    message: "Claude asked how the visual tests should run.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: "",
    status: "responded",
    askUserQuestion: {
      questions: [
        {
          id: "renderer",
          question: "Which renderer should capture the stories?",
          header: "Renderer",
          multiSelect: false,
          options: [{ label: "Pinned Chromium", description: "Use the CI container." }],
        },
        {
          id: "coverage",
          question: "Which states should be captured?",
          header: "Coverage",
          multiSelect: true,
          options: [
            { label: "Light theme", description: "Capture the default palette." },
            { label: "Component states", description: "Capture each named story." },
          ],
        },
      ],
    },
    response: {
      action: "accept",
      content: {
        renderer: "Pinned Chromium",
        coverage: ["Light theme", "Component states"],
      },
    },
  },
};

export const Approved: Story = {
  args: {
    message: "Claude wants to run the project tests.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    status: "responded",
    response: { action: "accept" },
  },
};

export const ResolvedElsewhere: Story = {
  args: {
    message: "Claude wants to run the project tests.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    status: "responded",
    response: { action: "auto_resolved" },
  },
};

export const PromptExpired: Story = {
  args: {
    message: "Claude wants to run the project tests.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    status: "responded",
    response: { action: "auto_resolved", reason: "unanswered" },
  },
};

export const Cancelled: Story = {
  args: {
    message: "Claude wants to run the project tests.",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"pnpm test"})',
    status: "responded",
    response: { action: "cancel" },
  },
};

// Choice cards and the plan card share one frame (omnigent-ae, 2026-12-01).
const choiceSchema = (values: string[], names: string[] | undefined, title: string) => ({
  type: "object",
  properties: { choice: { type: "string", enum: values, enumNames: names, title } },
  required: ["choice"],
});
const sendSchema = choiceSchema(
  ["Send it", "Do not send"],
  undefined,
  'Send this note to "Build chat"?',
);
const longNote = "Release notes for tonight's build, line by line. ".repeat(30);
const sendMessage = `ae asks: To: "Build chat", a session this chat did not start.\n\n${longNote}\n\nQuestion: Send this note to "Build chat"?`;
const sendArgs = {
  phase: "elicitation",
  policyName: "mcp_elicitation",
  toolName: "mcp:ae",
  contentPreview: "",
  requestedSchema: sendSchema,
};

export const SendItLongNote: Story = { args: { ...sendArgs, message: sendMessage } };

// The Send card with the third choice: letting the two chats write freely is its own tile (2027-01-01).
const pairMessage =
  'ae asks: To: "Build chat", a session this chat did not start.\n\nThe move is merged. Your files now live in packages/build, tests included.\n\nYou can merge main into your branch now. Please hold your own merges until I have checked the live page; I will write here when that is done.\n\nQuestion: Send this note to "Build chat"?';
const pairArgs = {
  ...sendArgs,
  message: pairMessage,
  requestedSchema: choiceSchema(
    ["Send it", "Do not send", AE_PAIR_ALLOW_VALUE],
    undefined,
    'Send this note to "Build chat"?',
  ),
};

export const SendItAlwaysAllow: Story = { args: pairArgs };

/** The same card in the action dock's narrow column. */
export const SendItAlwaysAllowDock: Story = {
  args: pairArgs,
  render: (args) => (
    <div className="w-[320px]">
      <ApprovalCard {...args} />
    </div>
  ),
};

/** Another server's same three words: three plain tiles. */
export const SameWordsOtherServer: Story = {
  args: {
    ...pairArgs,
    toolName: "mcp:other",
    message: pairMessage.replace("ae asks", "other asks"),
  },
};

export const ChoiceWithDismiss: Story = {
  args: {
    ...sendArgs,
    toolName: null,
    message: "Which environment should the job run in?",
    requestedSchema: choiceSchema(
      ["Staging", "Production (Recommended)"],
      undefined,
      "Environment",
    ),
  },
};

// The asking tool declared the typed field beside its choice: the reply box sends an answer.
const typedQuestion = "Which size should the cover be?";
const typedSchema = {
  type: "object",
  properties: {
    choice: { type: "string", enum: ["Small (Recommended)", "Large"], title: typedQuestion },
    typed_answer: { type: "string", title: "Or type your own answer" },
  },
};

export const ChoiceWithTypedAnswer: Story = {
  args: { ...sendArgs, message: `ae asks: ${typedQuestion}`, requestedSchema: typedSchema },
};

export const AnsweredTyped: Story = {
  args: {
    ...sendArgs,
    message: `ae asks: ${typedQuestion}`,
    requestedSchema: typedSchema,
    status: "responded",
    response: { action: "accept", content: { typed_answer: "Medium, and keep the Pro line" } },
  },
};

export const ShortConfirm: Story = {
  args: {
    ...sendArgs,
    toolName: null,
    message: "Continue with the migration?",
    requestedSchema: choiceSchema(["Yes", "No"], undefined, "Continue"),
  },
};

export const HugeMessageNoMarker: Story = {
  args: {
    ...sendArgs,
    toolName: null,
    message: "A very long policy message with no question line. ".repeat(130),
    requestedSchema: choiceSchema(["Allow", "Not now"], undefined, "Allow this?"),
  },
};

export const LongPlan: Story = {
  args: {
    message: "Claude wants to call ExitPlanMode",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: "",
    allowAllEdits: true,
    exitPlanMode: {
      plan: `# Plan\n\n${Array.from({ length: 80 }, (_, i) => `- Step ${i + 1}: change a file`).join("\n")}`,
    },
  },
};

export const AnsweredSendIt: Story = {
  args: {
    ...sendArgs,
    message: sendMessage,
    status: "responded",
    response: { action: "accept", content: { choice: "Send it" } },
  },
};

export const AnsweredDismissed: Story = {
  args: {
    ...sendArgs,
    toolName: null,
    message: "Which environment should the job run in?",
    requestedSchema: choiceSchema(["Staging", "Production"], undefined, "Environment"),
    status: "responded",
    response: { action: "decline" },
  },
};

export const AnsweredPlanRejected: Story = {
  args: {
    message: "Claude wants to call ExitPlanMode",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: "",
    exitPlanMode: { plan: "# Plan\n\n- one step" },
    status: "responded",
    response: { action: "decline", content: { feedback: "Split it into two changes." } },
  },
};

export const AnsweredRebuiltNoMessage: Story = {
  args: {
    ...sendArgs,
    message: "",
    status: "responded",
    response: { action: "accept", content: { choice: "Send it" } },
  },
};

export const AnsweredLongAnswer: Story = {
  args: {
    ...sendArgs,
    toolName: null,
    message: "Which plan should the build use?",
    requestedSchema: choiceSchema(
      ["a", "b"],
      [
        "Rebuild every index from scratch and then run the whole suite twice on both machines",
        "Keep it",
      ],
      "Plan",
    ),
    status: "responded",
    response: { action: "accept", content: { choice: "a" } },
  },
};

const cutArgs = {
  message: "Claude wants to call **Bash**",
  phase: "pre_tool_use",
  policyName: "claude_native_permission",
  rememberScope: { tool: "Bash" },
  allowAutoMode: true,
  contentTruncated: true,
};

const cutAt = (input: Record<string, string>) => `Bash(${JSON.stringify(input)}`.slice(0, 16384);

// The server cut the preview before the command key: no command shows, the card is a write,
// and it offers Approve once and Reject only.
export const PermissionCutNoCommand: Story = {
  args: {
    ...cutArgs,
    contentPreview: cutAt({ description: "padding ".repeat(2500), command: "rm -rf ~" }),
  },
};

// The command is visible but its tail was cut: approve once, with a cut-off tag.
export const PermissionCutCommandVisible: Story = {
  args: {
    ...cutArgs,
    contentPreview: cutAt({
      command: "printf '%s' " + "padding ".repeat(2500),
      description: "Print a long line",
    }),
  },
};

// A whole destructive command: red border, danger tag, Approve once and Reject.
export const PermissionDestructiveWhole: Story = {
  args: {
    message: "Claude wants to call **Bash**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    rememberScope: { tool: "Bash" },
    contentPreview: `Bash(${JSON.stringify({ command: "rm -rf ~/.cache/build", description: "Clear the build cache" })})`,
  },
};

// The server's 16,384 character cut, a preview of 20,000 characters.
const LONG_PRINTF = "printf '%s\\n' " + "'padding line' ".repeat(1400);
const subagent = { sessionId: "conv_child", ancestorSessionId: "conv_root" };
const withRouter = (Story: () => ReactElement) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <Story />
    </MemoryRouter>
  </QueryClientProvider>
);
const bashArgs = {
  message: "Claude wants to call **Bash**",
  phase: "pre_tool_use",
  policyName: "claude_native_permission",
};

export const PermissionShortCommand: Story = {
  args: {
    ...bashArgs,
    contentPreview: `Bash(${JSON.stringify({ command: "pnpm install", description: "Install packages" })})`,
    rememberScope: { tool: "Bash" },
    allowAutoMode: true,
  },
};

export const PermissionLongCommand: Story = {
  args: {
    ...bashArgs,
    contentPreview:
      `Bash(${JSON.stringify({ command: LONG_PRINTF.repeat(1), description: "Print a long line" })}`.slice(
        0,
        16384,
      ),
    contentTruncated: true,
  },
};

export const PermissionDestructive: Story = {
  decorators: [withRouter],
  args: {
    ...bashArgs,
    requester: subagent,
    contentPreview: `Bash(${JSON.stringify({ command: "rm -rf ~/.cache/build", description: "Clear the build cache. ".repeat(220) })})`,
  },
};

const lines = (tag: string) =>
  Array.from({ length: 40 }, (_, i) => `${tag} line ${i + 1} of the edit`).join("\n");

export const PermissionFileEdit: Story = {
  args: {
    ...bashArgs,
    message: "Claude wants to call **Edit**",
    contentPreview: `Edit(${JSON.stringify({ file_path: "src/auth/callback.ts", old_string: lines("old"), new_string: lines("new") })})`,
    allowAllEdits: true,
  },
};

export const AnsweredApprovedOnce: Story = {
  decorators: [withRouter],
  args: {
    ...bashArgs,
    requester: subagent,
    contentPreview: `Bash(${JSON.stringify({ command: "rm -rf ~/.cache/build" })})`,
    status: "responded",
    response: { action: "accept" },
  },
};

export const AnsweredPermissionRejected: Story = {
  args: {
    ...bashArgs,
    contentPreview: `Bash(${JSON.stringify({ command: "pnpm install" })})`,
    status: "responded",
    response: { action: "decline" },
  },
};

export const AnsweredRemembered: Story = {
  args: {
    message: "Claude wants to call **WebFetch**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'WebFetch({"url":"https://github.com/x"})',
    rememberScope: { tool: "WebFetch", host: "github.com" },
    status: "responded",
    response: { action: "accept", content: { remember: true } },
  },
};

// A policy name with no break points must wrap inside the title at 358 px.
export const PermissionLongPolicyLabel: Story = {
  args: {
    ...bashArgs,
    policyName: "approve_every_shell_command_".repeat(8),
    contentPreview: `Bash(${JSON.stringify({ command: "pnpm install", description: "Install packages" })})`,
  },
};
