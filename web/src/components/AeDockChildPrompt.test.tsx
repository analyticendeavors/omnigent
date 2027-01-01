import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AeDockChildPrompt as DockItem } from "@/lib/aeActionDock";
import type { ElicitationBlock } from "@/lib/blocks";
import { authenticatedFetch } from "@/lib/identity";
import { useChatStore } from "@/store/chatStore";
import { AeDockChildPrompt } from "./AeDockChildPrompt";

vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  authenticatedFetch: vi.fn(),
}));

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

describe("AeDockChildPrompt — a child's Send card", () => {
  const message = 'ae asks: To: "Build chat".\n\nQuestion: Send this note?';
  const always = "Send it, and always allow these two";

  it.each([
    [always, () => screen.getByTestId("ae-pair-allow"), { ae_pair_shown: message }],
    ["Send it", () => screen.getByRole("button", { name: /Send it$/ }), {}],
  ])("posts the press on %s to the child chat", async (choice, tile, shown) => {
    const fetchMock = vi.mocked(authenticatedFetch);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json({ queued: false }));
    useChatStore.setState({ conversationId: "lead_1" });
    renderDock(
      block({
        message,
        toolName: "mcp:ae",
        targetSessionId: "child_1",
        contentPreview: "",
        rememberScope: undefined,
        allowAutoMode: false,
        requestedSchema: {
          type: "object",
          properties: {
            choice: { type: "string", enum: ["Send it", "Do not send", always] },
          },
          required: ["choice"],
        },
      }),
    );
    fireEvent.click(tile());
    const posts = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/resolve"));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]![0]).toBe("/v1/sessions/child_1/elicitations/elic_cut/resolve");
    expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({
      action: "accept",
      content: { choice },
      _meta: { ...shown, source: "card" },
    });
    useChatStore.setState({ conversationId: null });
  });
});
