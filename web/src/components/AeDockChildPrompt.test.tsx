import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AeDockChildPrompt as DockItem } from "@/lib/aeActionDock";
import type { ElicitationBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";
import { AeDockChildPrompt } from "./AeDockChildPrompt";

const item = {
  kind: "childPrompt",
  key: "childPrompt:elic_cut",
  anchor: "elic_cut",
  childId: "child_1",
  childTitle: "A child",
  text: "ls",
} as unknown as DockItem;

const block = (over: Partial<ElicitationBlock>): ElicitationBlock => ({
  type: "elicitation",
  ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "r", itemId: null },
  elicitationId: "elic_cut",
  message: "Claude wants to call **Bash**",
  phase: "pre_tool_use",
  policyName: "claude_native_permission",
  contentPreview: 'Bash({"command": "pnpm install"})',
  requestedSchema: {},
  status: "pending",
  response: null,
  rememberScope: { tool: "Bash" },
  allowAutoMode: true,
  ...over,
});

function renderDock(b: ElicitationBlock) {
  useChatStore.setState({ blocks: [b] } as Partial<ReturnType<typeof useChatStore.getState>>);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          <AeDockChildPrompt item={item} />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  useChatStore.setState({ blocks: [] } as Partial<ReturnType<typeof useChatStore.getState>>);
});

describe("AeDockChildPrompt — a child's cut permission preview", () => {
  // Review round 1, S1: the dock's Approve is drawn only beside the command it approves.
  it("shows the command beside Approve once", () => {
    renderDock(block({ contentTruncated: true }));
    const approve = screen.getByRole("button", { name: "Approve once" });
    expect(approve.closest('[data-testid="approval-card"]')).toHaveTextContent(/pnpm install/);
  });

  it("offers Approve once and Reject only when the server flagged a whole preview as cut", () => {
    renderDock(block({ contentTruncated: true }));
    expect(screen.getByRole("button", { name: "Approve once" })).toBeDefined();
    expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(1);
    expect(screen.queryByTestId("approval-card-remember")).toBeNull();
    expect(screen.queryByRole("button", { name: /auto mode|always allow/i })).toBeNull();
  });

  it("still offers remember on a whole preview the server did not flag", () => {
    renderDock(block({}));
    expect(screen.getByTestId("approval-card-remember")).toBeDefined();
  });
});
