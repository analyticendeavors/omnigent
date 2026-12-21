import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { childSessionsQueryKey, type ChildSessionInfo } from "@/hooks/useChildSessions";
import { BlockStream } from "@/lib/blockStream";
import { buildBubbles, type RenderItem } from "@/lib/renderItems";
import { parseEventLines } from "@/lib/sse";
import { useChatStore } from "@/store/chatStore";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { AE_EXPLAIN_MORE_FEEDBACK } from "@/lib/aeExplainMore";
import {
  askSchema,
  cardSchema,
  changed,
  finishedSchema,
  queueSchema,
} from "@/lib/aeMasterCardFixture";
import { ApprovalCard, ElicitationCard } from "./ApprovalCard";

afterEach(() => {
  cleanup();
});

/** A button's visible label without the hidden number chip. */
function labelOf(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[aria-hidden='true']").forEach((n) => n.remove());
  return copy.textContent ?? "";
}

describe("ApprovalCard — binary approve/reject", () => {
  it("renders Approve and Reject buttons when requestedSchema has no enum", () => {
    // Policy-ASK and PermissionRequest cards arrive with an empty
    // schema (binary decision). The card should render the
    // existing two-button layout.
    render(
      <ApprovalCard
        elicitationId="elic_x"
        message="Approve running rm -rf /tmp/cache?"
        phase="tool_call"
        policyName="approve_shell_commands"
        contentPreview="rm -rf /tmp/cache"
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    expect(screen.getByRole("button", { name: /approve/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject/i })).toBeDefined();
    expect(screen.queryByTestId("approval-card-options")).toBeNull();
  });

  it("shows the harness name instead of the synthetic policy stamp on native prompts", () => {
    // Native-harness bridges stamp provenance ids ("claude_native_permission",
    // phase "pre_tool_use"). The card header must show the product name and
    // drop the constant phase chip — internal ids read as debug output.
    const props = {
      elicitationId: "elic_native",
      message: "Claude wants to call **Bash**",
      phase: "pre_tool_use",
      policyName: "claude_native_permission",
      contentPreview: "Bash({})",
      requestedSchema: {},
    } as const;
    const { rerender } = render(<ApprovalCard {...props} status="pending" response={null} />);
    expect(screen.getByText(/Claude Code/)).toBeDefined();
    expect(screen.queryByText(/claude_native_permission/)).toBeNull();
    expect(screen.queryByText(/pre_tool_use/)).toBeNull();

    // Same mapping on the responded pill (the state that lingers in the
    // transcript after the verdict).
    rerender(<ApprovalCard {...props} status="responded" response={{ action: "accept" }} />);
    expect(screen.getByText(/Claude Code/)).toBeDefined();
    expect(screen.queryByText(/claude_native_permission/)).toBeNull();
    // A plain tool approval has no content of its own, so the gating
    // message is the only record of WHAT was approved — it stays.
    expect(screen.getByText(/wants to call/)).toBeDefined();
  });

  it("names every native vendor, and shows no tag when the stamp names none", () => {
    // The prefix table is derived from NATIVE_CODING_AGENTS, so vendors that
    // stamp `<key>_native_permission` are covered without a per-vendor entry.
    for (const [policyName, displayName] of [
      ["kiro_native_permission", "Kiro"],
      ["qwen_native_permission", "Qwen Code"],
      ["agy_native_permission", "Antigravity"],
    ]) {
      render(
        <ApprovalCard
          elicitationId="elic_vendor"
          message="Agent wants approval to run a tool"
          phase="pre_tool_use"
          policyName={policyName}
          contentPreview=""
          requestedSchema={{}}
          status="pending"
          response={null}
        />,
      );
      expect(screen.getByText(new RegExp(displayName))).toBeDefined();
      expect(screen.queryByText(new RegExp(policyName))).toBeNull();
      cleanup();
    }

    // The generic hook's vendor-less fallback: still provenance, so the tag
    // slot stays empty rather than printing "native_permission".
    render(
      <ApprovalCard
        elicitationId="elic_vendorless"
        message="Agent wants approval to run a tool"
        phase="pre_tool_use"
        policyName="native_permission"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.queryByText(/native_permission/)).toBeNull();
    expect(screen.queryByText(/pre_tool_use/)).toBeNull();
  });

  it("keeps user-authored policy names and phase verbatim", () => {
    // Policy asks are gated by a policy the user wrote — its name and
    // phase tell them which rule fired, so no prettifying.
    render(
      <ApprovalCard
        elicitationId="elic_policy"
        message="Approve running rm -rf /tmp/cache?"
        phase="tool_call"
        policyName="approve_shell_commands"
        contentPreview="rm -rf /tmp/cache"
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.getByText(/approve_shell_commands/)).toBeDefined();
    expect(screen.getByTestId("approval-summary-text").textContent).toBe(
      "Approve running rm -rf /tmp/cache?",
    );
  });

  it("renders Codex command approvals from structured extras instead of raw JSON", () => {
    // Codex command approval frames carry internal correlation ids in
    // content_preview. The card should show only user-relevant command
    // details; otherwise the web prompt becomes a raw transport dump.
    render(
      <ApprovalCard
        elicitationId="elic_cmd"
        message="Codex wants to run **/bin/zsh -lc '.venv/bin/python -m pytest -q'**"
        phase="codex_command_approval"
        policyName="codex_native_command_approval"
        contentPreview={JSON.stringify({
          threadId: "thread_123",
          turnId: "turn_123",
          itemId: "item_cmd",
          commandActions: [{ type: "unknown", command: "pytest" }],
          command: "/bin/zsh -lc '.venv/bin/python -m pytest -q'",
        })}
        requestedSchema={{}}
        status="pending"
        response={null}
        codexCommand={{
          command: "/bin/zsh -lc '.venv/bin/python -m pytest -q'",
          cwd: "/Users/example/project",
          reason: "Run the focused pytest suite.",
          execPolicyAmendment: null,
        }}
      />,
    );

    expect(screen.getByText("Run a command")).toBeDefined();
    expect(screen.getByText("Run the focused pytest suite.")).toBeDefined();
    expect(
      screen.getAllByText("/bin/zsh -lc '.venv/bin/python -m pytest -q'").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("/Users/example/project")).toBeDefined();
    expect(screen.queryByText(/thread_123/)).toBeNull();
    expect(screen.queryByText(/commandActions/)).toBeNull();
    expect(screen.queryByText(/\*\*\/bin\/zsh/)).toBeNull();
    expect(screen.getByTestId("codex-command-actions")).toBeDefined();
    expect(screen.getByRole("button", { name: /approve/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject/i })).toBeDefined();
  });

  it("submits Codex execpolicy amendments when the remember option is clicked", () => {
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_cmd_policy"
        message="Codex wants to run pytest"
        phase="codex_command_approval"
        policyName="codex_native_command_approval"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        codexCommand={{
          command: ".venv/bin/python -m pytest -q",
          cwd: "/Users/example/project",
          reason: "Run the focused pytest suite.",
          execPolicyAmendment: [".venv/bin/python", "-m", "pytest"],
        }}
      />,
    );

    const rememberButton = screen.getByRole("button", { name: /^remember$/i });

    fireEvent.click(rememberButton);

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_cmd_policy",
      "accept",
      {
        execpolicy_amendment: [".venv/bin/python", "-m", "pytest"],
      },
      { source: "card" },
    );
  });
});

const LASTING = /always allow|don't ask again|allow all edits|auto mode|this session/i;

/** A cut permission card offers Approve once and Reject and no lasting choice. */
function expectApproveOnceOnly() {
  expect(screen.getByRole("button", { name: "Approve once" })).toBeDefined();
  expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: LASTING })).toBeNull();
  expect(screen.queryByTestId("approval-card-remember")).toBeNull();
}

describe("ElicitationCard — a preview the server flagged as cut", () => {
  // The previews parse whole, so only the flag can make them approve once only.
  const cases = [
    ["Bash", 'Bash({"command": "pnpm install"})'],
    ["Edit", 'Edit({"file_path":"a/B.tsx","old_string":"x","new_string":"y"})'],
  ];
  const cardFor = (preview: string, cut: boolean) => {
    const events = parseEventLines([
      JSON.stringify({
        event: "response.elicitation_request",
        data: {
          type: "response.elicitation_request",
          elicitation_id: "elic_cut",
          params: {
            mode: "form",
            message: "Claude wants to call **Bash**",
            phase: "pre_tool_use",
            policy_name: "claude_native_permission",
            content_preview: preview,
            requestedSchema: {},
            ...(cut ? { content_truncated: true } : {}),
            remember_scope: { tool: "Bash" },
            allow_all_edits: true,
            allow_auto_mode: true,
          },
        },
      }),
    ]);
    const bubble = buildBubbles(new BlockStream().reduceSync([...events]), null)[0];
    if (bubble.kind !== "assistant") throw new Error("Expected an assistant bubble");
    const item = bubble.items[0];
    if (item.kind !== "elicitation") throw new Error("Expected an elicitation card");
    return item;
  };

  it.each(cases)(
    "carries content_truncated from the event to a %s card: approve once only",
    (_t, preview) => {
      const item = cardFor(preview, true);
      expect(item.contentTruncated).toBe(true);
      render(<ElicitationCard item={item} />);
      expectApproveOnceOnly();
    },
  );

  it.each(cases)(
    "keeps a lasting choice on the same whole %s preview with no flag",
    (_t, preview) => {
      render(<ElicitationCard item={cardFor(preview, false)} />);
      expect(screen.getAllByRole("button", { name: LASTING }).length).toBeGreaterThan(0);
    },
  );
});

describe("ApprovalCard — approve & switch to auto mode", () => {
  const props = {
    elicitationId: "elic_auto",
    message: "Claude wants to call **Bash**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Bash({"command":"touch x"})',
    requestedSchema: {},
    status: "pending" as const,
    response: null,
  };

  it.each([undefined, false])("does not offer auto mode when the hint is %s", (allowAutoMode) => {
    render(<ApprovalCard {...props} allowAutoMode={allowAutoMode} />);
    expect(screen.queryByRole("button", { name: /^auto mode$/i })).toBeNull();
  });

  it("preserves the server capability through parsing, reduction, and rendering", () => {
    const events = [
      ...parseEventLines([
        JSON.stringify({
          event: "response.elicitation_request",
          data: {
            type: "response.elicitation_request",
            elicitation_id: props.elicitationId,
            params: {
              mode: "form",
              message: props.message,
              phase: props.phase,
              policy_name: props.policyName,
              requestedSchema: {},
              allow_auto_mode: true,
            },
          },
        }),
      ]),
    ];
    const blocks = new BlockStream().reduceSync(events);
    const bubbles = buildBubbles(blocks, null);
    const bubble = bubbles[0];
    expect(bubble.kind).toBe("assistant");
    if (bubble.kind !== "assistant") throw new Error("Expected an assistant bubble");
    const item = bubble.items[0];
    expect(item.kind).toBe("elicitation");
    if (item.kind !== "elicitation") throw new Error("Expected an elicitation card");
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy });

    render(<ElicitationCard item={item} />);
    fireEvent.click(screen.getByRole("button", { name: /^auto mode$/i }));

    expect(submitSpy).toHaveBeenCalledExactlyOnceWith(
      props.elicitationId,
      "accept",
      {
        allow_auto_mode: true,
      },
      { source: "card" },
    );
  });

  it("keeps ordinary approval and rejection separate from the mode switch", () => {
    const onSubmit = vi.fn();
    render(<ApprovalCard {...props} allowAutoMode onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    expect(onSubmit).toHaveBeenLastCalledWith(props.elicitationId, "accept");
    fireEvent.click(screen.getByRole("button", { name: /^reject$/i }));
    expect(onSubmit).toHaveBeenLastCalledWith(props.elicitationId, "decline");
    fireEvent.click(screen.getByRole("button", { name: /^auto mode$/i }));
    expect(onSubmit).toHaveBeenLastCalledWith(props.elicitationId, "accept", {
      allow_auto_mode: true,
    });
  });

  it.each([
    {
      allowAllEdits: true,
      button: /^all edits$/i,
      content: { allow_all_edits: true },
    },
    {
      rememberScope: { tool: "Bash" },
      button: /^don't ask again$/i,
      content: { remember: true },
    },
  ])("retains the narrower $button action alongside auto mode", (scope) => {
    const onSubmit = vi.fn();
    render(<ApprovalCard {...props} {...scope} allowAutoMode onSubmit={onSubmit} />);
    expect(screen.getByRole("button", { name: /^auto mode$/i })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: scope.button }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(props.elicitationId, "accept", scope.content);
  });

  it.each([
    ["accept", "Approved · auto mode"],
    ["decline", "Rejected"],
  ] as const)("shows the correct outcome for %s", (action, label) => {
    render(
      <ApprovalCard
        {...props}
        allowAutoMode
        status="responded"
        response={{ action, content: { allow_auto_mode: true } }}
      />,
    );
    expect(screen.getByText(label)).toBeDefined();
    expect(screen.queryByRole("button", { name: /^auto mode$/i })).toBeNull();
  });
});

describe("ApprovalCard — accept & allow all edits", () => {
  beforeEach(() => {
    useChatStore.setState({ conversationId: "conv_abc", blocks: [] });
  });

  it("renders the third button only when allowAllEdits is set", () => {
    // The button must appear exactly when the server stamped the
    // edit-tool hint. If it leaked onto every binary card, users on
    // non-edit / non-claude-native prompts would see an action that
    // can't switch acceptEdits mode (a no-op).
    const { rerender } = render(
      <ApprovalCard
        elicitationId="elic_edit"
        message="Claude wants to call **Edit**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Edit({})"
        requestedSchema={{}}
        status="pending"
        response={null}
        allowAllEdits={true}
      />,
    );
    expect(screen.getByRole("button", { name: /^all edits$/i })).toBeDefined();
    // Approve and Reject still flank it.
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject/i })).toBeDefined();

    // Without the hint (the default for Bash, codex, claude-sdk, etc.)
    // the third button is gone — proving the gating, not just that the
    // button can render.
    rerender(
      <ApprovalCard
        elicitationId="elic_bash"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.queryByRole("button", { name: /^all edits$/i })).toBeNull();
  });

  it("submits {action: 'accept', content: {allow_all_edits: true}} on click", () => {
    // The server reads ``content.allow_all_edits`` to emit the
    // ``setMode`` permission update. A wrong content shape here means
    // the session never switches to acceptEdits and the button
    // silently degrades to a plain Approve.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_edit_click"
        message="Claude wants to call **Write**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Write({})"
        requestedSchema={{}}
        status="pending"
        response={null}
        allowAllEdits={true}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^all edits$/i }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_edit_click",
      "accept",
      {
        allow_all_edits: true,
      },
      { source: "card" },
    );
  });

  it("renders the auto-accepting-edits label in the responded state", () => {
    // After accepting via the button, the store stamps
    // ``content.allow_all_edits`` so the responded pill reflects that
    // the session switched to auto-accept-edits — distinct from a
    // plain "Approved".
    render(
      <ApprovalCard
        elicitationId="elic_edit_done"
        message="Claude wants to call **Edit**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Edit({})"
        requestedSchema={{}}
        status="responded"
        response={{ action: "accept", content: { allow_all_edits: true } }}
        allowAllEdits={true}
      />,
    );

    expect(screen.getByText(/auto-accepting edits/i)).toBeDefined();
  });
});

describe("ApprovalCard — approve & don't ask again (persistent allow rule)", () => {
  beforeEach(() => {
    useChatStore.setState({ conversationId: "conv_abc", blocks: [] });
  });

  it("labels the remember button by the WebFetch host and hides it without the hint", () => {
    // The server stamps ``remember_scope`` only for non-edit tools.
    // For WebFetch the button names the domain so the user knows the
    // rule is domain-scoped, not tool-wide.
    const { rerender } = render(
      <ApprovalCard
        elicitationId="elic_wf"
        message="Claude wants to call **WebFetch**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview='WebFetch({"url": "https://github.com/a/b"})'
        requestedSchema={{}}
        status="pending"
        response={null}
        rememberScope={{ tool: "WebFetch", host: "github.com" }}
      />,
    );
    const rememberButton = screen.getByTestId("approval-card-remember");
    expect(rememberButton).toBeDefined();
    // The tooltip spells out the (session-scoped) domain grant.
    expect(rememberButton).toHaveAccessibleDescription(
      /Won't ask again for github\.com for the rest of this session/,
    );
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject/i })).toBeDefined();

    // No hint (edit tool / ExitPlanMode / AskUserQuestion) → no button.
    rerender(
      <ApprovalCard
        elicitationId="elic_edit"
        message="Claude wants to call **Edit**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Edit({})"
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.queryByTestId("approval-card-remember")).toBeNull();
  });

  it("labels the remember button by the tool name for a tool-wide scope", () => {
    // Non-WebFetch tools get a tool-wide scope (no host), so the
    // button names the tool instead of a domain.
    render(
      <ApprovalCard
        elicitationId="elic_bash"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="pending"
        response={null}
        rememberScope={{ tool: "Bash" }}
      />,
    );
    const rememberButton = screen.getByTestId("approval-card-remember");
    expect(rememberButton.textContent).toBe("Don't ask again");
    // The tooltip names the tool; a tool-wide grant is broader than a domain, so it says "any".
    expect(rememberButton).toHaveAccessibleDescription(/don't ask again for Bash/);
    expect(rememberButton).toHaveAccessibleDescription(
      /Won't ask again for any Bash call for the rest of this session/,
    );
  });

  it("lets a long remember target wrap inside the card", () => {
    render(
      <ApprovalCard
        elicitationId="elic_long"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="pending"
        response={null}
        rememberScope={{ tool: "mcp__ae__omni_set_status" }}
      />,
    );
    // The button shows the short label, so a long tool name only reaches the tooltip.
    const tile = screen.getByTestId("approval-card-remember");
    expect(tile.textContent).toBe("Don't ask again");
    expect(tile).toHaveAccessibleDescription(/mcp__ae__omni_set_status/);
    expect(tile).not.toHaveAttribute("title");
    // The check marks it as an approve, like the Approve tile beside it.
    expect(tile.querySelector("svg")).not.toBeNull();
  });

  it("shows the remember tile's tip as a narrow card: full label over its description", async () => {
    render(
      <ApprovalCard
        elicitationId="elic_tip"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="pending"
        response={null}
        rememberScope={{ tool: "mcp__ae__omni_set_status" }}
      />,
    );
    fireEvent.focus(screen.getByTestId("approval-card-remember"));
    const tip = await screen.findByTestId("approval-tile-tip");
    expect(tip).toHaveClass("max-w-64", "flex-col");
    const lines = Array.from(tip.querySelectorAll(":scope > span")).map((n) => n.textContent);
    expect(lines.slice(0, 2)).toEqual([
      "Approve & don't ask again for mcp__ae__omni_set_status",
      "Won't ask again for any mcp__ae__omni_set_status call for the rest of this session",
    ]);
  });

  it("submits {action: 'accept', content: {remember: true}} on click", () => {
    // The server reads ``content.remember`` to emit the ``addRules``
    // permission update; it re-derives the scope itself, so the client
    // sends only the flag.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_wf_click"
        message="Claude wants to call **WebFetch**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview='WebFetch({"url": "https://github.com/a/b"})'
        requestedSchema={{}}
        status="pending"
        response={null}
        rememberScope={{ tool: "WebFetch", host: "github.com" }}
      />,
    );

    fireEvent.click(screen.getByTestId("approval-card-remember"));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_wf_click",
      "accept",
      {
        remember: true,
      },
      { source: "card" },
    );
  });

  it("renders the won't-ask-again label in the responded state", () => {
    render(
      <ApprovalCard
        elicitationId="elic_wf_done"
        message="Claude wants to call **WebFetch**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview='WebFetch({"url": "https://github.com/a/b"})'
        requestedSchema={{}}
        status="responded"
        response={{ action: "accept", content: { remember: true } }}
        rememberScope={{ tool: "WebFetch", host: "github.com" }}
      />,
    );

    expect(screen.getByText(/won't ask again for github\.com/i)).toBeDefined();
  });
});

describe("ApprovalCard — Codex MCP persistence choices", () => {
  it("renders advertised persistence modes and returns the selected mode in _meta", () => {
    const submitSpy = vi.fn();
    render(
      <ApprovalCard
        elicitationId="elic_codex_mcp"
        message={'Allow the omnigent MCP server to run tool "sys_read_inbox"?'}
        phase="codex_mcp_elicitation"
        policyName="codex_native_mcp_elicitation"
        contentPreview="{}"
        requestedSchema={{}}
        status="pending"
        response={null}
        codexPersistModes={["session", "always"]}
        onSubmit={submitSpy}
      />,
    );

    const sessionButton = screen.getByRole("button", { name: /^this session$/i });
    const alwaysButton = screen.getByRole("button", { name: /always allow/i });
    expect(sessionButton).toBeDefined();
    expect(alwaysButton).toBeDefined();

    fireEvent.click(sessionButton);
    expect(submitSpy).toHaveBeenCalledWith("elic_codex_mcp", "accept", undefined, {
      persist: "session",
    });

    fireEvent.click(alwaysButton);
    expect(submitSpy).toHaveBeenLastCalledWith("elic_codex_mcp", "accept", undefined, {
      persist: "always",
    });
  });
});

describe("ApprovalCard — multi-choice options", () => {
  beforeEach(() => {
    useChatStore.setState({
      conversationId: "conv_abc",
      blocks: [],
    });
  });

  it("renders one button per option when requestedSchema describes an enum answer", () => {
    // The ask-user-question endpoint produces a schema with an
    // enum on `properties.answer`. The card must render those as
    // option buttons — without this branch the user sees an
    // approve/reject pair that doesn't match the question Claude
    // asked.
    render(
      <ApprovalCard
        elicitationId="elic_aqu"
        message="Which framework should we use?"
        phase="ask_user_question"
        policyName="claude_native_ask_user_question"
        contentPreview="Which framework should we use?"
        requestedSchema={{
          type: "object",
          properties: {
            answer: { type: "string", enum: ["React", "Vue", "Svelte"] },
          },
          required: ["answer"],
        }}
        status="pending"
        response={null}
      />,
    );

    const container = screen.getByTestId("approval-card-options");
    expect(container).toBeDefined();
    expect(screen.getByRole("button", { name: "React" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Vue" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Svelte" })).toBeDefined();
    // No binary buttons in this mode.
    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /reject/i })).toBeNull();
  });

  it("submits {action: 'accept', content: {answer: <label>}} when an option is clicked", () => {
    // The hook endpoint shapes `updatedInput.answers` from the
    // content payload — if the click submits an empty or wrong
    // content shape, the endpoint falls through to TUI and the
    // selection is lost.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_pick"
        message="Pick one"
        phase="ask_user_question"
        policyName="claude_native_ask_user_question"
        contentPreview="Pick one"
        requestedSchema={{
          type: "object",
          properties: {
            answer: { type: "string", enum: ["Alpha", "Beta"] },
          },
        }}
        status="pending"
        response={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Beta" }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_pick",
      "accept",
      { answer: "Beta" },
      { source: "card" },
    );
  });

  it("renders 'Selected: <label>' on the responded card when content carries an answer", () => {
    // The store stamps `response.content.answer` after a successful
    // submit so the responded pill can show the actual choice
    // rather than a generic "Approved" label.
    render(
      <ApprovalCard
        elicitationId="elic_done"
        message="Pick one"
        phase="ask_user_question"
        policyName="claude_native_ask_user_question"
        contentPreview="Pick one"
        requestedSchema={{
          type: "object",
          properties: {
            answer: { type: "string", enum: ["Alpha", "Beta"] },
          },
        }}
        status="responded"
        response={{ action: "accept", content: { answer: "Alpha" } }}
      />,
    );

    expect(screen.getByText(/Selected: Alpha/)).toBeDefined();
  });
});

describe("ApprovalCard — AskUserQuestion form (parsed from content_preview)", () => {
  beforeEach(() => {
    useChatStore.setState({ conversationId: "conv_abc", blocks: [] });
    // A one-question pop-up ignores taps for 500 ms after it mounts (the mis-tap guard).
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const armed = () => act(() => void vi.advanceTimersByTime(600));

  const sampleSinglePreview =
    'AskUserQuestion({"questions": [{"question": "Which framework?", ' +
    '"header": "Framework", "options": [{"label": "React"}, {"label": "Vue"}], ' +
    '"multiSelect": false}]})';

  const sampleMultiPreview =
    'AskUserQuestion({"questions": [' +
    '{"question": "Pick snacks", "options": ' +
    '[{"label": "Popcorn"}, {"label": "Pretzels"}], "multiSelect": true}]})';

  it("renders the form (radio inputs) for a single-select question", () => {
    // Single-select must use radios so the user can only pick one
    // — checkboxes would imply multi-select which mismatches the
    // tool's contract. Includes the trailing custom-input row's
    // radio for free-form entry.
    render(
      <ApprovalCard
        elicitationId="elic_form"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    expect(screen.getByTestId("ask-user-question-form")).toBeDefined();
    expect(screen.getByText("Which framework?")).toBeDefined();
    expect(screen.getByText("Framework")).toBeDefined();
    // One question, one choice each, no details: the options are one-tap buttons, and only the
    // custom row (free-form) keeps a radio.
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "React" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Vue" })).toBeDefined();
  });

  it("lets a long unbroken URL in the question wrap instead of overflowing", () => {
    const url = "https://github.com/example-org/example-repo/pull/2842";
    const preview =
      'AskUserQuestion({"questions": [{"question": "PR ' +
      url +
      ' is green", "options": [{"label": "Merge"}, {"label": "Wait"}], ' +
      '"multiSelect": false}]})';
    render(
      <ApprovalCard
        elicitationId="elic_wrap"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={preview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    const section = screen.getByTestId("ask-user-question-section");
    expect(section.className).toContain("min-w-0");
    const legend = section.querySelector("legend")!;
    expect(legend.className).toContain("[overflow-wrap:anywhere]");
    const optionText = screen.getByText("Merge").parentElement!;
    expect(optionText.className).toContain("min-w-0");
    expect(optionText.className).toContain("[overflow-wrap:anywhere]");
  });

  it("renders checkbox inputs for a multiSelect question", () => {
    render(
      <ApprovalCard
        elicitationId="elic_multi"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleMultiPreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    // 2 option checkboxes + 1 custom-row checkbox (free-form).
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes[0]!.getAttribute("type")).toBe("checkbox");
  });

  it("gates Submit until every question has at least one selection", () => {
    // Without this gate Submit fires with half-filled answers and
    // the user can't tell which questions still need attention.
    render(
      <ApprovalCard
        elicitationId="elic_gate"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    // Submit shows only for the typed answer; a choice tap sends at once.
    expect(screen.queryByRole("button", { name: /submit/i })).toBeNull();
    fireEvent.click(screen.getByTestId("ask-user-question-custom-toggle"));
    const submit = screen.getByRole("button", { name: /submit/i });
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByTestId("ask-user-question-custom-input"), {
      target: { value: "Solid" },
    });
    expect(submit.hasAttribute("disabled")).toBe(false);
  });

  it("submits gathered answers via submitApproval on click", () => {
    // The chat store gets ``{action: "accept", content}`` where
    // ``content`` IS the flat answers map — each question text is
    // a top-level key, with the selected label as the value.
    // Matches MCP's ElicitResult.content shape (str|int|float|bool|
    // list[str]|null per field). Wrapping in a nested ``answers``
    // object would fail server-side validation.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_submit"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    armed();
    fireEvent.click(screen.getByRole("button", { name: "Vue" }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_submit",
      "accept",
      {
        "Which framework?": "Vue",
      },
      { source: "card" },
    );
  });

  it("submits structured question answers keyed by id when present", () => {
    // Codex requestUserInput questions carry stable ids that the
    // app-server expects in the result. The display text is only UI
    // copy; submitting by text would make the server return an empty
    // answers object to Codex.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_codex_id"
        message="Codex needs input"
        phase="codex_request_user_input"
        policyName="codex_native_request_user_input"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              id: "framework",
              question: "Which framework?",
              header: "Framework",
              options: [{ label: "React" }, { label: "Vue" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    armed();
    fireEvent.click(screen.getByRole("button", { name: "React" }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_codex_id",
      "accept",
      {
        framework: "React",
      },
      { source: "card" },
    );
  });

  it("labels Codex structured input prompts as Codex prompts", () => {
    // Codex and Claude share the structured AskUserQuestion renderer,
    // but the title must reflect the producer. Otherwise a Codex plan
    // prompt in web incorrectly says "Claude has questions".
    render(
      <ApprovalCard
        elicitationId="elic_codex_label"
        message="Codex needs input"
        phase="codex_request_user_input"
        policyName="codex_native_request_user_input"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              id: "plan_decision",
              question: "Implement this plan?",
              header: "Plan",
              options: [{ label: "Yes, implement this plan" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Codex needs input")).toBeDefined();
    expect(screen.queryByText("Claude has questions")).toBeNull();
  });

  it("labels Antigravity structured input prompts as Antigravity prompts", () => {
    // Antigravity (agy) reuses the same AskUserQuestion renderer via the
    // ``ask_user_question`` extra, so the title must reflect the producer
    // rather than defaulting to "Claude has questions".
    render(
      <ApprovalCard
        elicitationId="elic_agy_label"
        message="Antigravity needs your input"
        phase="agy_ask_question"
        policyName="agy_native_ask_question"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              id: "0",
              question: "What type of project?",
              options: [{ label: "Web app" }, { label: "CLI tool" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Antigravity needs your input")).toBeDefined();
    expect(screen.queryByText("Claude has questions")).toBeNull();
  });

  it("labels Cursor structured input prompts as Cursor prompts", () => {
    // Cursor's AskQuestion reuses the same AskUserQuestion renderer (the
    // runner translates it into the preview shape), so the title must reflect
    // the producer rather than defaulting to "Claude has questions".
    render(
      <ApprovalCard
        elicitationId="elic_cursor_label"
        message="AskQuestion Demo"
        phase="pre_tool_use"
        policyName="cursor_native_permission"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              id: "demo_topic",
              question: "What kind of example would you like to see?",
              options: [{ label: "A coding-related question" }, { label: "A workflow question" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Cursor has questions")).toBeDefined();
    expect(screen.queryByText("Claude has questions")).toBeNull();
  });

  it("submits multi-select answers as an array", () => {
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_multi_submit"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleMultiPreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    fireEvent.click(screen.getByLabelText("Popcorn"));
    fireEvent.click(screen.getByLabelText("Pretzels"));
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_multi_submit",
      "accept",
      {
        "Pick snacks": ["Popcorn", "Pretzels"],
      },
      { source: "card" },
    );
  });

  it("prefers the server-stamped askUserQuestion payload over content_preview", () => {
    // The structured payload carries the FULL questions+options
    // (not subject to content_preview's 1024-char truncation). The
    // card MUST render the structured version when both are
    // present, even if content_preview is empty or wrong.
    render(
      <ApprovalCard
        elicitationId="elic_structured"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="AskUserQuestion(<TRUNCATED-GARBAGE>"
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              question: "Which database?",
              options: [{ label: "Postgres" }, { label: "MySQL" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId("ask-user-question-form")).toBeDefined();
    expect(screen.getByText("Which database?")).toBeDefined();
    expect(screen.getByRole("button", { name: "Postgres" })).toBeDefined();
    expect(screen.getByRole("button", { name: "MySQL" })).toBeDefined();
  });

  it("renders one question at a time and navigates between them via Prev/Next", () => {
    // Carousel layout: only the current question's fieldset is in
    // the DOM. Without this guard the form stacks every question
    // vertically, which becomes unreadable for 3+ question batches.
    render(
      <ApprovalCard
        elicitationId="elic_carousel"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              question: "First?",
              header: "",
              options: [{ label: "A", description: "" }],
              multiSelect: false,
            },
            {
              question: "Second?",
              header: "",
              options: [{ label: "B", description: "" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    // Only the first question's fieldset is rendered.
    expect(screen.getByTestId("ask-user-question-progress").textContent).toBe("Question 1 of 2:");
    expect(screen.getByText("First?")).toBeDefined();
    expect(screen.queryByText("Second?")).toBeNull();

    // Next reveals the second question.
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(screen.getByTestId("ask-user-question-progress").textContent).toBe("Question 2 of 2:");
    expect(screen.queryByText("First?")).toBeNull();
    expect(screen.getByText("Second?")).toBeDefined();

    // Prev returns to the first.
    fireEvent.click(screen.getByTestId("ask-user-question-prev"));
    expect(screen.getByText("First?")).toBeDefined();
  });

  it("hides Submit until the carousel is on the final question", () => {
    // Submit is the only path to commit the form, so it only
    // makes sense on the last slide — earlier slides expose Next.
    // Without this, users could submit prematurely and the LLM
    // sees half-filled answers.
    render(
      <ApprovalCard
        elicitationId="elic_submit_last"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              question: "Q1",
              header: "",
              options: [{ label: "A", description: "" }],
              multiSelect: false,
            },
            {
              question: "Q2",
              header: "",
              options: [{ label: "B", description: "" }],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    expect(screen.queryByTestId("ask-user-question-submit")).toBeNull();
    fireEvent.click(screen.getByTestId("ask-user-question-next"));
    expect(screen.getByTestId("ask-user-question-submit")).toBeDefined();
  });

  it("accepts a custom-text answer that wins over the radio selection", () => {
    // Single-select: typing in the custom input OVERRIDES any
    // selected radio. The user clearly wants their typed value;
    // submitting a stale radio click would silently lose the
    // free-form answer.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_custom_single"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    // A choice tap would send at once, so the typed answer is the one that goes.
    fireEvent.change(screen.getByTestId("ask-user-question-custom-input"), {
      target: { value: "Solid" },
    });
    fireEvent.click(screen.getByTestId("ask-user-question-submit"));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_custom_single",
      "accept",
      {
        "Which framework?": "Solid",
      },
      { source: "card" },
    );
  });

  it("appends custom-text answer to multi-select checkbox selections", () => {
    // Multi-select: custom text is APPENDED to the checked
    // options on submit. The user can both pick known options
    // AND volunteer a free-form addition.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);

    render(
      <ApprovalCard
        elicitationId="elic_custom_multi"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleMultiPreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    fireEvent.click(screen.getByLabelText("Popcorn"));
    fireEvent.change(screen.getByTestId("ask-user-question-custom-input"), {
      target: { value: "Chips" },
    });
    fireEvent.click(screen.getByTestId("ask-user-question-submit"));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_custom_multi",
      "accept",
      {
        "Pick snacks": ["Popcorn", "Chips"],
      },
      { source: "card" },
    );
  });

  it("auto-checks the custom radio when the user starts typing", () => {
    // The custom row's radio/checkbox needs to be selected for
    // the typed value to count as the answer. Auto-checking on
    // first keystroke means the user doesn't have to click twice
    // (type + click radio). Without this, typing alone leaves the
    // question "unanswered" which surprises the user — they typed
    // something, yet Submit stays disabled.
    render(
      <ApprovalCard
        elicitationId="elic_autocheck"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );

    const customToggle = screen.getByTestId("ask-user-question-custom-toggle") as HTMLInputElement;
    expect(customToggle.checked).toBe(false);

    fireEvent.change(screen.getByTestId("ask-user-question-custom-input"), {
      target: { value: "Solid" },
    });

    // Picking up the latest DOM state — auto-check should now be on.
    expect(
      (screen.getByTestId("ask-user-question-custom-toggle") as HTMLInputElement).checked,
    ).toBe(true);
    expect(screen.getByTestId("ask-user-question-submit").hasAttribute("disabled")).toBe(false);
  });

  it("renders the preview of selected options that carry a preview field", () => {
    // Selected option's `preview` ride through into a <pre> below
    // the options. Unselected previews stay hidden so the card
    // doesn't dump every preview at once.
    render(
      <ApprovalCard
        elicitationId="elic_preview"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
        askUserQuestion={{
          questions: [
            {
              question: "Layout?",
              header: "",
              options: [
                {
                  label: "Two-pane",
                  description: "Side-by-side",
                  preview: "[editor] | [output]",
                },
                { label: "Single", description: "One pane", preview: "[editor only]" },
              ],
              multiSelect: false,
            },
          ],
        }}
      />,
    );

    // No selection yet → no preview block.
    expect(screen.queryByTestId("ask-user-question-previews")).toBeNull();

    // Description is concatenated into the label text by the DOM
    // so a literal ``getByLabelText("Two-pane")`` doesn't match;
    // a regex picks out the label by its prefix.
    // The preview stays folded until "Show preview" is pressed, and a new
    // pick folds it again.
    const showPreview = () => fireEvent.click(screen.getByRole("button", { name: "Show preview" }));
    fireEvent.click(screen.getByLabelText(/Two-pane/));
    showPreview();
    const previews = screen.getByTestId("ask-user-question-previews");
    expect(previews.textContent).toContain("[editor] | [output]");
    expect(previews.textContent).not.toContain("[editor only]");

    fireEvent.click(screen.getByLabelText(/Single/));
    showPreview();
    expect(screen.getByTestId("ask-user-question-previews").textContent).toContain("[editor only]");
  });

  it("renders 'Submitted' with the answer summary in the responded state", () => {
    // After submit the card retains the response so the user (and
    // anyone scrolling history) can see what was chosen rather than
    // a generic "Approved" pill. ``content`` is the flat MCP map.
    render(
      <ApprovalCard
        elicitationId="elic_done"
        message="Claude wants to call AskUserQuestion"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview={sampleSinglePreview}
        requestedSchema={{}}
        status="responded"
        response={{
          action: "accept",
          content: { "Which framework?": "Vue" },
        }}
      />,
    );

    expect(screen.getByText("Vue")).toBeDefined();
    expect(screen.getByText("Which framework?")).toBeDefined();
    // The user already answered, so the pending-tense gating message
    // ("wants to call AskUserQuestion") would read as if the prompt
    // were still outstanding.
    expect(screen.queryByText(/wants to call/)).toBeNull();
  });
});

describe("ApprovalCard — ExitPlanMode plan review", () => {
  const samplePlan =
    "# Migration plan\n\nMove the parser into **its own module**.\n\n- step one\n- step two\n";
  const planProps = {
    message: "Claude wants to call **ExitPlanMode**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: `ExitPlanMode({"plan": "# Migration plan"})`,
    requestedSchema: {},
    exitPlanMode: {
      plan: samplePlan,
      planFilePath: "/Users/example/.claude/plans/migration.md",
    },
    // The server stamps the auto-mode hint on every plan card.
    allowAllEdits: true,
  } as const;

  beforeEach(() => {
    useChatStore.setState({ conversationId: "conv_abc", blocks: [] });
  });

  it("renders the plan as markdown with the three plan-review actions", async () => {
    // The structured `exitPlanMode` extra must drive a dedicated
    // plan card: markdown-rendered plan + the three native-dialog
    // actions — NOT the generic binary card with a raw JSON preview.
    render(
      <ApprovalCard elicitationId="elic_plan" status="pending" response={null} {...planProps} />,
    );

    expect(screen.getByText("Plan review")).toBeDefined();
    // Markdown parsed: the heading text renders as element content
    // (Streamdown parses async — wait for it). If the plan were
    // dumped as preformatted JSON, the literal "# Migration plan"
    // marker would appear instead of a parsed heading.
    expect(await screen.findByRole("heading", { name: "Migration plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: /yes, auto mode/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /yes, ask before each edit/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /change the plan/i })).toBeDefined();
    // The generic binary buttons and the raw preview must NOT render.
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull();
    expect(screen.queryByText(/ExitPlanMode\(/)).toBeNull();
  });

  it("submits {accept, allow_all_edits} for 'Yes, auto mode'", () => {
    // Auto mode rides the same content flag as the edit-tool
    // affordance; the server echoes setMode→auto. A wrong shape
    // here means the plan executes but every edit re-prompts.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_plan_auto"
        status="pending"
        response={null}
        {...planProps}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /yes, auto mode/i }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_plan_auto",
      "accept",
      {
        allow_all_edits: true,
      },
      { source: "card" },
    );
  });

  it("submits a plain accept for 'Yes, ask before each edit'", () => {
    // Plain accept must carry NO content — an accidental
    // allow_all_edits here would silently flip the session into
    // acceptEdits without the user choosing auto mode.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_plan_manual"
        status="pending"
        response={null}
        {...planProps}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /yes, ask before each edit/i }));

    // Third arg is the content slot — explicitly undefined (no flags).
    expect(submitSpy).toHaveBeenCalledWith("elic_plan_manual", "accept", undefined, {
      source: "card",
    });
  });

  it("reveals a feedback textarea and submits decline with the typed feedback", () => {
    // The feedback must reach the server as `content.feedback` — it
    // becomes the deny `message` Claude revises the plan against.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_plan_reject"
        status="pending"
        response={null}
        {...planProps}
      />,
    );

    // No textarea until the reject action is chosen.
    expect(screen.queryByTestId("exit-plan-mode-feedback")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /change the plan/i }));
    const textarea = screen.getByPlaceholderText(/what should change/i);
    fireEvent.change(textarea, { target: { value: "Use a feature flag instead." } });
    fireEvent.click(screen.getByRole("button", { name: /reject plan/i }));

    expect(submitSpy).toHaveBeenCalledWith(
      "elic_plan_reject",
      "decline",
      {
        feedback: "Use a feature flag instead.",
      },
      { source: "card" },
    );
  });

  it("submits a plain decline when the feedback is left empty", () => {
    // Whitespace-only feedback must not ship an empty `feedback`
    // string — the server would forward "" as the deny message.
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_plan_reject_bare"
        status="pending"
        response={null}
        {...planProps}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /change the plan/i }));
    fireEvent.change(screen.getByPlaceholderText(/what should change/i), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: /reject plan/i }));

    expect(submitSpy).toHaveBeenCalledWith("elic_plan_reject_bare", "decline", undefined, {
      source: "card",
    });
  });

  it("renders plan-specific responded labels and echoes rejection feedback", () => {
    // The responded pill must say what happened to the PLAN (and in
    // which mode), and a rejection must surface the feedback so the
    // chat history shows why the plan went back for revision.
    const { rerender } = render(
      <ApprovalCard
        elicitationId="elic_plan_done"
        status="responded"
        response={{ action: "accept", content: { allow_all_edits: true } }}
        {...planProps}
      />,
    );
    expect(screen.getByText("Plan approved, auto mode")).toBeDefined();

    rerender(
      <ApprovalCard
        elicitationId="elic_plan_done"
        status="responded"
        response={{ action: "accept" }}
        {...planProps}
      />,
    );
    expect(screen.getByText("Plan approved")).toBeDefined();
    // Same as an answered question: the plan was already reviewed, so
    // the verdict label stands alone without the pending-tense ask.
    expect(screen.queryByText(/wants to call/)).toBeNull();

    rerender(
      <ApprovalCard
        elicitationId="elic_plan_done"
        status="responded"
        response={{ action: "decline", content: { feedback: "Too risky, split it up." } }}
        {...planProps}
      />,
    );
    expect(screen.getByText("Plan rejected")).toBeDefined();
    expect(screen.getByTestId("plan-rejection-feedback").textContent).toContain(
      "Too risky, split it up.",
    );
  });
});

describe("ApprovalCard — resolved-elsewhere pill", () => {
  const props = {
    elicitationId: "elic_auto",
    message: "Cursor wants approval to run a shell command",
    phase: "pre_tool_use",
    policyName: "cursor_native_permission",
    contentPreview: "Bash({})",
    requestedSchema: {},
    status: "responded",
    response: { action: "auto_resolved" },
  } as const;

  it("explains the status from the info icon's accessible label", () => {
    render(
      <TooltipProvider>
        <ApprovalCard {...props} />
      </TooltipProvider>,
    );

    expect(screen.getByText("Resolved elsewhere")).toBeDefined();
    const trigger = screen.getByLabelText(/answered outside this view/i);
    expect(trigger).toBeDefined();
    expect(trigger.getAttribute("aria-label")?.toLowerCase()).not.toBe("resolved elsewhere");
  });

  it("opens the explanation when the trigger takes keyboard focus", async () => {
    render(
      <TooltipProvider>
        <ApprovalCard {...props} />
      </TooltipProvider>,
    );

    const trigger = screen.getByLabelText(/answered outside this view/i);
    expect(trigger.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/answered outside this view/i);
  });
});

describe("ApprovalCard — cancel verdict", () => {
  it("renders a cancel as Cancelled, not Rejected", () => {
    // A prompt dismissed without a decision (turn aborted, prompt
    // withdrawn on another surface) is not a rejection — labelling it
    // "Rejected" implies a verdict the user never gave.
    render(
      <ApprovalCard
        elicitationId="elic_cancel"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="responded"
        response={{ action: "cancel" }}
      />,
    );

    expect(screen.getByText(/Cancelled/)).toBeDefined();
    expect(screen.queryByText(/Rejected/)).toBeNull();
  });
});

describe("ApprovalCard — prompt expired", () => {
  it("says the prompt expired and how to resume instead of 'Resolved elsewhere'", () => {
    // The server's deferred clear fires when the hook stopped waiting and
    // nobody answered. "Resolved elsewhere" implied someone had, which
    // left the session looking ambiguously stuck.
    render(
      <ApprovalCard
        elicitationId="elic_expired"
        message="Claude wants to call **Bash**"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview="Bash({})"
        requestedSchema={{}}
        status="responded"
        response={{ action: "auto_resolved", reason: "unanswered" }}
      />,
    );

    expect(screen.getByText(/Prompt expired/)).toBeDefined();
    expect(screen.getByTestId("prompt-expired-hint").textContent).toContain(
      "Send a message to continue",
    );
    expect(screen.queryByText(/Resolved elsewhere/)).toBeNull();
  });

  it("keeps the neutral pill for an auto-resolve with no reason", () => {
    render(
      <TooltipProvider>
        <ApprovalCard
          elicitationId="elic_neutral"
          message="Claude wants to call **Bash**"
          phase="pre_tool_use"
          policyName="claude_native_permission"
          contentPreview="Bash({})"
          requestedSchema={{}}
          status="responded"
          response={{ action: "auto_resolved" }}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText(/Resolved elsewhere/)).toBeDefined();
    expect(screen.queryByTestId("prompt-expired-hint")).toBeNull();
  });
});

describe("ElicitationCard — prompts mirrored from a sub-agent", () => {
  type ElicitationItem = Extract<RenderItem, { kind: "elicitation" }>;

  function elicitationItem(overrides: Partial<ElicitationItem> = {}): ElicitationItem {
    return {
      kind: "elicitation",
      itemId: null,
      elicitationId: "elic_child",
      targetSessionId: "conv_child",
      message: "Claude wants to call **Bash**",
      phase: "pre_tool_use",
      policyName: "claude_native_permission",
      contentPreview: "Bash({})",
      requestedSchema: {},
      status: "pending",
      response: null,
      ...overrides,
    };
  }

  function childSession(overrides: Partial<ChildSessionInfo> = {}): ChildSessionInfo {
    return {
      id: "conv_child",
      title: "claude-native:review",
      task_summary: "Review the auth change",
      tool: "claude-native",
      session_name: "review",
      labels: {},
      current_task_status: "in_progress",
      busy: true,
      last_message_preview: null,
      pending_elicitations_count: 1,
      ...overrides,
    };
  }

  function renderCard(
    item: ElicitationItem,
    cache: Record<string, ChildSessionInfo[]>,
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  ) {
    for (const [parentId, children] of Object.entries(cache)) {
      queryClient.setQueryData(childSessionsQueryKey(parentId), children);
    }
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <TooltipProvider>
            <ElicitationCard item={item} />
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    useChatStore.setState({ conversationId: "conv_parent", blocks: [] });
  });

  it("names and links the child session on pending and responded cards", () => {
    // WHY: the parent can run a different harness than the child, so a card
    // tagged "Claude Code" in a Codex chat must say which sub-agent asked.
    const cache = { conv_parent: [childSession()] };
    const { unmount } = renderCard(elicitationItem(), cache);
    const requester = screen.getByTestId("approval-card-requester");
    expect(requester).toHaveTextContent("Requested by sub-agent Review the auth change");
    expect(within(requester).getByRole("link")).toHaveAttribute("href", "/c/conv_child");
    unmount();

    renderCard(
      elicitationItem({
        status: "responded",
        response: { action: "accept", content: { allow_auto_mode: true } },
      }),
      cache,
    );
    expect(screen.getByText("Approved · auto mode")).toBeDefined();
    expect(screen.getByTestId("approval-card-requester")).toHaveTextContent(
      "Requested by sub-agent Review the auth change",
    );
  });

  it("finds a deeper descendant in the cached tree", () => {
    renderCard(elicitationItem({ targetSessionId: "conv_grandchild" }), {
      conv_parent: [childSession()],
      conv_child: [
        childSession({ id: "conv_grandchild", task_summary: "Run the migration tests" }),
      ],
    });
    expect(screen.getByTestId("approval-card-requester")).toHaveTextContent(
      "Requested by sub-agent Run the migration tests",
    );
  });

  it("names a deeper descendant once its parent's list is cached after mount", () => {
    // WHY: deeper lists are only read from the cache; a card mounted before
    // the Agents rail loads them must still pick up the label.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderCard(
      elicitationItem({ targetSessionId: "conv_grandchild" }),
      { conv_parent: [childSession()] },
      queryClient,
    );
    expect(screen.getByTestId("approval-card-requester")).toHaveTextContent(
      "Requested by a sub-agent",
    );

    act(() => {
      queryClient.setQueryData(childSessionsQueryKey("conv_child"), [
        childSession({ id: "conv_grandchild", task_summary: "Run the migration tests" }),
      ]);
    });
    expect(screen.getByTestId("approval-card-requester")).toHaveTextContent(
      "Requested by sub-agent Run the migration tests",
    );
  });

  it("still links the sub-agent when its summary is not loaded", () => {
    renderCard(elicitationItem(), { conv_parent: [] });
    const requester = screen.getByTestId("approval-card-requester");
    expect(requester).toHaveTextContent("Requested by a sub-agent");
    expect(within(requester).getByRole("link")).toHaveAttribute("href", "/c/conv_child");
  });

  it("treats an empty label as missing", () => {
    // WHY: label fields fall through with ``??``, so an empty summary would
    // otherwise render an empty, invisible link.
    renderCard(elicitationItem(), { conv_parent: [childSession({ task_summary: "" })] });
    const requester = screen.getByTestId("approval-card-requester");
    expect(requester).toHaveTextContent("Requested by a sub-agent");
    expect(within(requester).getByRole("link")).toHaveTextContent("sub-agent");
  });

  it.each([
    { name: "no target", targetSessionId: null },
    { name: "the viewed session as target", targetSessionId: "conv_parent" },
  ])("omits the requester line for a prompt with $name", ({ targetSessionId }) => {
    renderCard(elicitationItem({ targetSessionId }), { conv_parent: [childSession()] });
    expect(screen.getByTestId("approval-card")).toBeDefined();
    expect(screen.queryByTestId("approval-card-requester")).toBeNull();
  });
});

describe("ApprovalCard — gating message emphasis", () => {
  const props = {
    elicitationId: "elic_emphasis",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: 'Grep({"pattern":"probe"})',
    requestedSchema: {},
  } as const;

  it("shows the bridge's **tool name** bold without the markers, pending and responded", () => {
    // The hook publishes "<harness> wants to call **<tool>**"; the card must
    // not print that string verbatim, asterisks included.
    const message = "Claude wants to call **Bash**";
    const { rerender } = render(
      <ApprovalCard {...props} message={message} status="pending" response={null} />,
    );
    let card = screen.getByTestId("approval-card");
    expect(card.textContent).not.toContain("**");
    expect(within(card).getByText("Search for probe")).toBeDefined();

    rerender(
      <ApprovalCard
        {...props}
        message={message}
        status="responded"
        response={{ action: "decline" }}
      />,
    );
    card = screen.getByTestId("approval-card");
    expect(card.textContent).not.toContain("**");
    expect(within(card).getByText("Bash", { selector: "strong" })).toBeDefined();
  });

  it("leaves a policy prompt's raw command text verbatim", () => {
    // Policy ASK reasons embed the unescaped command the user is approving; the
    // full set of non-matching shapes lives in ElicitationMessage.test.tsx.
    const message = "Agent wants to call sys_os_shell('echo **x** y pkg/__init__.py'). Approve?";
    render(
      <ApprovalCard
        {...props}
        phase="tool_call"
        policyName="approve_shell_commands"
        contentPreview=""
        message={message}
        status="pending"
        response={null}
      />,
    );
    const card = screen.getByTestId("approval-card");
    expect(within(card).getByText(message)).toBeDefined();
    expect(card.querySelector("strong, em")).toBeNull();
  });
});

describe("ApprovalCard — AE single-choice form shows one button per choice", () => {
  const confirmSchema = {
    type: "object",
    properties: {
      "Confirm the operation": {
        type: "string",
        enum: ["Yes", "No"],
        enumNames: ["Continue the operation", "Decline the operation"],
      },
    },
    required: ["Confirm the operation"],
  };

  it("renders Continue and Decline buttons and no select, and Continue posts the accept", () => {
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_confirm"
        message="Confirm the operation"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={confirmSchema}
        status="pending"
        response={null}
      />,
    );

    const continueBtn = screen.getByRole("button", { name: "Continue the operation" });
    expect(labelOf(continueBtn)).toBe("Continue the operation");
    expect(continueBtn.getAttribute("title")).toBe("Continue the operation");
    expect(labelOf(screen.getByRole("button", { name: "Decline the operation" }))).toBe(
      "Decline the operation",
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /submit|reject/i })).toBeNull();

    fireEvent.click(continueBtn);
    expect(submitSpy).toHaveBeenCalledExactlyOnceWith(
      "elic_confirm",
      "accept",
      {
        "Confirm the operation": "Yes",
      },
      { source: "card" },
    );
  });

  const renderChoice = (schema: Record<string, unknown>, submitSpy = vi.fn()) => {
    useChatStore.setState({ submitApproval: submitSpy.mockResolvedValue(undefined) } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        elicitationId="elic_c"
        message="Which environment?"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={schema}
        status="pending"
        response={null}
      />,
    );
    return submitSpy;
  };
  const envSchema = (extra: Record<string, unknown> = {}, required = ["Env"]) => ({
    type: "object",
    properties: {
      Env: {
        type: "string",
        enum: ["dev", "prod"],
        title: "Environment",
        description: "Where to run",
        ...extra,
      },
    },
    required,
  });

  it("keeps the form for an optional enum field", () => {
    renderChoice(envSchema({}, []));
    expect(screen.getByRole("combobox")).toBeDefined();
    expect(screen.queryByTestId("approval-card-choices")).toBeNull();
  });

  const typedSchema = {
    type: "object",
    properties: {
      choice: { type: "string", enum: ["Small (Recommended)", "Large"], title: "Which size?" },
      typed_answer: { type: "string", title: "Or type your own answer" },
    },
  };
  const typeAndSend = (words: string) => {
    fireEvent.change(screen.getByTestId("ae-typed-answer-box"), { target: { value: words } });
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
  };

  it("sends typed words back in the tool's typed field, and a tile still sends its value", () => {
    const spy = renderChoice(typedSchema);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("button", { name: /Small/ })).toBeDefined();
    typeAndSend("Medium, with the Pro line");
    expect(spy).toHaveBeenCalledExactlyOnceWith(
      "elic_c",
      "accept",
      { typed_answer: "Medium, with the Pro line" },
      { source: "card" },
    );
  });

  it("a tile on a typed pop-up sends only the choice", () => {
    const spy = renderChoice(typedSchema);
    fireEvent.click(screen.getByRole("button", { name: "Large" }));
    expect(spy).toHaveBeenCalledExactlyOnceWith(
      "elic_c",
      "accept",
      { choice: "Large" },
      { source: "card" },
    );
  });

  const pendingBlock = (targetSessionId?: string) =>
    [
      { type: "elicitation", elicitationId: "elic_c", status: "pending", targetSessionId },
    ] as unknown as ReturnType<typeof useChatStore.getState>["blocks"];

  it("typed words on another tool's choice decline it and go to the chat as a message", async () => {
    const enqueueFor = vi.fn();
    useChatStore.setState({ conversationId: "s1", blocks: pendingBlock(), enqueueFor });
    const spy = renderChoice(envSchema());
    spy.mockResolvedValue(true);
    typeAndSend("Neither, run it on staging");
    expect(spy).toHaveBeenCalledExactlyOnceWith("elic_c", "decline", undefined, { source: "card" });
    await waitFor(() =>
      expect(enqueueFor).toHaveBeenCalledExactlyOnceWith(
        "s1",
        "Typed answer to your pop-up, which I declined: Neither, run it on staging",
      ),
    );
  });

  it("a refused decline queues nothing", async () => {
    const enqueueFor = vi.fn();
    useChatStore.setState({ conversationId: "s1", blocks: pendingBlock(), enqueueFor });
    const spy = renderChoice(envSchema());
    spy.mockResolvedValue(false);
    typeAndSend("Neither, run it on staging");
    await waitFor(() => expect(spy).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(enqueueFor).not.toHaveBeenCalled();
  });

  it("offers no decline box on a helper's pop-up drawn in its lead's chat", () => {
    // The dock draws the helper's card with no requester; the store block names the helper.
    useChatStore.setState({ conversationId: "lead", blocks: pendingBlock("child") });
    renderChoice(envSchema());
    expect(screen.getByRole("button", { name: "dev" })).toBeDefined();
    expect(screen.queryByTestId("ae-typed-answer")).toBeNull();
  });

  it("still takes a typed answer on a helper's pop-up when the tool offered the field", () => {
    useChatStore.setState({ conversationId: "lead", blocks: pendingBlock("child") });
    const spy = renderChoice(typedSchema);
    typeAndSend("Medium");
    expect(spy).toHaveBeenCalledExactlyOnceWith(
      "elic_c",
      "accept",
      { typed_answer: "Medium" },
      { source: "card" },
    );
  });

  it("offers no decline box where the words could not reach the asking chat", () => {
    useChatStore.setState({ conversationId: "s1", blocks: pendingBlock() });
    render(
      <ApprovalCard
        elicitationId="elic_c"
        message="Which environment?"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={envSchema()}
        status="pending"
        response={null}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "dev" })).toBeDefined();
    expect(screen.queryByTestId("ae-typed-answer")).toBeNull();
  });

  it("names a tile's value, not typed words, when the choice itself is called typed_answer", () => {
    render(
      <ApprovalCard
        elicitationId="elic_c"
        message="Which size?"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{
          type: "object",
          properties: { typed_answer: { type: "string", enum: ["Small", "Large"] } },
          required: ["typed_answer"],
        }}
        status="responded"
        response={{ action: "accept", content: { typed_answer: "Small" } }}
      />,
    );
    expect(screen.getByText("Small")).toBeDefined();
    expect(screen.queryByText(/You typed/)).toBeNull();
  });

  it("shows the typed words on the folded line of an answered pop-up", () => {
    render(
      <ApprovalCard
        elicitationId="elic_c"
        message="Which size?"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={typedSchema}
        status="responded"
        response={{ action: "accept", content: { typed_answer: "Medium, with the Pro line" } }}
      />,
    );
    expect(screen.getByText("You typed: Medium, with the Pro line")).toBeDefined();
  });

  it("adds Dismiss when no choice declines, and Dismiss posts decline", () => {
    const spy = renderChoice(envSchema());
    expect(screen.getByRole("button", { name: "dev" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(spy).toHaveBeenCalledExactlyOnceWith("elic_c", "decline", undefined, { source: "card" });
  });

  it("shows no Reject for a Yes/No confirmation", () => {
    renderChoice(confirmSchema);
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("names the group by the field title and describes it", () => {
    renderChoice(envSchema());
    const group = screen.getByRole("group", { name: "Environment" });
    expect(group.getAttribute("aria-describedby")).toBeTruthy();
    expect(group.textContent).toContain("Where to run");
  });

  it("disables every button after the first tap so a double tap posts once", () => {
    const spy = renderChoice(envSchema());
    const dev = screen.getByRole("button", { name: "dev" });
    fireEvent.click(dev);
    fireEvent.click(dev);
    expect(spy).toHaveBeenCalledExactlyOnceWith(
      "elic_c",
      "accept",
      { Env: "dev" },
      { source: "card" },
    );
    expect(screen.getByRole("button", { name: "prod" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Dismiss" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("ApprovalCard — a single-choice card, patch A (2026-11-29)", () => {
  const choose = (enumValues: string[], title: string, message: string, extra = {}) => ({
    props: {
      elicitationId: "elic_q",
      message,
      phase: "pre_tool_use",
      policyName: "claude_native_permission",
      contentPreview: "",
      requestedSchema: {
        type: "object",
        properties: { choice: { type: "string", enum: enumValues, title, ...extra } },
        required: ["choice"],
      },
    },
  });

  it("is titled Question and draws the message once", () => {
    const { props } = choose(["Plain", "Long"], "Which format?", "ae asks: Which format?");
    render(<ApprovalCard {...props} status="pending" response={null} />);
    expect(screen.getByText("Question")).toBeDefined();
    expect(screen.queryByText("Approval required")).toBeNull();
    // The legend only repeats the end of the message: it stays for screen readers, unseen.
    expect(screen.getByText("Which format?", { selector: "legend" }).className).toContain(
      "sr-only",
    );
  });

  it("keeps the legend visible when the message does not end with the title", () => {
    const { props } = choose(["Plain", "Long"], "Format", "Pick the format for the export");
    render(<ApprovalCard {...props} status="pending" response={null} />);
    const legend = screen.getByText("Format").closest("legend")!;
    expect(legend.className).not.toContain("sr-only");
  });

  it("shows a 100 character label whole and six choices as six buttons", () => {
    const long = "L".repeat(100);
    const values = [long, "b", "c", "d", "e", "f"];
    const { props } = choose(values, "T", "m");
    render(<ApprovalCard {...props} status="pending" response={null} />);
    expect(labelOf(screen.getByRole("button", { name: long }))).toBe(long);
    expect(screen.getByTestId("approval-card-choices").querySelectorAll("button")).toHaveLength(7);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDefined();
  });

  it("names the pick on the answered card and does not print the message again", () => {
    const { props } = choose(["Plain", "Long"], "Which format?", "A long unique question text?");
    render(
      <ApprovalCard
        {...props}
        status="responded"
        response={{ action: "accept", content: { choice: "Long" } }}
      />,
    );
    // One answered line: the question, then the pick without a "Selected:" prefix.
    expect(screen.getByText("A long unique question text?")).toBeDefined();
    expect(screen.getByText("Long")).toBeDefined();
  });

  it("names the pick by its display name, not its raw value", () => {
    const { props } = choose(["p", "l"], "Which format?", "Q?", {
      enumNames: ["Plain text", "Long form"],
    });
    render(
      <ApprovalCard
        {...props}
        status="responded"
        response={{ action: "accept", content: { choice: "l" } }}
      />,
    );
    expect(screen.getByText("Long form")).toBeDefined();
  });

  it("keeps two labels that share a tail whole", () => {
    const { props } = choose(["a", "b"], "Index", "Which index?", {
      enumNames: ["Keep the current index", "Rebuild the current index"],
    });
    render(<ApprovalCard {...props} status="pending" response={null} />);
    // The name is the aria-label, which was whole even when the text was trimmed: read the text.
    expect(labelOf(screen.getByRole("button", { name: "Keep the current index" }))).toBe(
      "Keep the current index",
    );
    expect(labelOf(screen.getByRole("button", { name: "Rebuild the current index" }))).toBe(
      "Rebuild the current index",
    );
  });
});

describe("ApprovalCard — the master chat's question card, patch B (2026-11-29)", () => {
  const MASTER = "feedfeedfeedfeedfeedfeedfeedfeed";
  const renderCard = (
    over: {
      conversationId?: string | null;
      requester?: { sessionId: string; ancestorSessionId: string } | null;
      schema?: Record<string, unknown>;
      status?: "pending" | "responded";
      response?: { action: "accept" | "decline"; content?: Record<string, unknown> } | null;
      masterId?: string | null;
      toolName?: string;
    } = {},
  ) => {
    const client = new QueryClient();
    if (over.masterId !== null) {
      client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, {
        sessionId: over.masterId ?? MASTER,
        waiting: 0,
        unseen: false,
      });
    }
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApprovalCard
            elicitationId="elic_card"
            message="Master chat · question 2 of 3 · ref 7Q2K"
            phase="pre_tool_use"
            policyName="claude_native_permission"
            contentPreview=""
            requestedSchema={over.schema ?? cardSchema()}
            status={over.status ?? "pending"}
            response={over.response ?? null}
            conversationId={"conversationId" in over ? over.conversationId : MASTER}
            requester={over.requester ?? null}
            toolName={over.toolName}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("opens a card with a reading at its top: the reveal marker is its first child", () => {
    renderCard({ schema: cardSchema(undefined, { reading: "Read this\nfirst" }) });
    const root = screen.getByTestId("ae-question-card");
    expect(root.firstElementChild?.tagName).toBe("SPAN");
    expect(root.firstElementChild?.hasAttribute("hidden")).toBe(true);
    expect(screen.getByTestId("ask-user-question-reading")).toBeDefined();
  });

  it("draws the card for this app's own tool and the plain card for another server's", () => {
    renderCard({ toolName: "mcp:ae" });
    expect(screen.getByTestId("ae-question-card")).toBeDefined();
    cleanup();
    renderCard({ toolName: "mcp:other" });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
  });

  it("draws the card in the registered master chat", () => {
    renderCard();
    expect(screen.getByTestId("ae-question-card")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("draws the plain card for the same data in any other conversation", () => {
    renderCard({ conversationId: "0123456789abcdef0123456789abcdef" });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    expect(screen.getByTestId("approval-card-choices")).toBeDefined();
  });

  it("draws the plain card with no conversation, no master chat known, or a requester", () => {
    renderCard({ conversationId: undefined });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    cleanup();
    renderCard({ masterId: null });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    cleanup();
    renderCard({ requester: { sessionId: "conv_child", ancestorSessionId: MASTER } });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
  });

  it("draws the plain card for malformed card data", () => {
    renderCard({ schema: changed(cardSchema(), (card) => void (card.v = 2)) });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    expect(screen.getByTestId("approval-card")).toBeDefined();
  });

  it("folds an answered card to one line that says what was picked", () => {
    renderCard({
      status: "responded",
      response: { action: "accept", content: { choice: "2. Add it now" } },
    });
    const line = screen.getByTestId("ae-question-answered");
    expect(line.textContent).toContain('You picked "Add it now"');
    expect(screen.queryByTestId("approval-card")).toBeNull();
  });
});

describe("ApprovalCard — the master chat's finished list (2026-11-29)", () => {
  const MASTER = "feedfeedfeedfeedfeedfeedfeedfeed";
  const renderList = (
    over: {
      conversationId?: string;
      schema?: Record<string, unknown>;
      status?: "pending" | "responded";
      response?: { action: "accept" | "decline"; content?: Record<string, unknown> } | null;
    } = {},
  ) => {
    const client = new QueryClient();
    client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: MASTER, waiting: 0, unseen: false });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApprovalCard
            elicitationId="elic_list"
            message="Master chat · 3 sessions finished · ref 7Q2K"
            phase="pre_tool_use"
            policyName="claude_native_permission"
            contentPreview=""
            requestedSchema={over.schema ?? finishedSchema()}
            status={over.status ?? "pending"}
            response={over.response ?? null}
            conversationId={over.conversationId ?? MASTER}
            requester={null}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("draws the list in the registered master chat and the ordinary form elsewhere", () => {
    renderList();
    expect(screen.getByTestId("ae-finished-card")).toBeDefined();
    cleanup();
    renderList({ conversationId: "0123456789abcdef0123456789abcdef" });
    expect(screen.queryByTestId("ae-finished-card")).toBeNull();
    expect(screen.getByTestId("approval-card")).toBeDefined();
  });

  it("falls back to the ordinary form for malformed list data", () => {
    renderList({ schema: changed(finishedSchema(), (card) => void (card.v = 2)) });
    expect(screen.queryByTestId("ae-finished-card")).toBeNull();
    expect(screen.getByTestId("approval-card")).toBeDefined();
  });

  it("folds an answered list to one line", () => {
    renderList({
      status: "responded",
      response: { action: "accept", content: { choice: "Close ticked", s1: true, s2: false } },
    });
    expect(screen.getByTestId("ae-finished-answered").textContent).toContain(
      'You picked "Close 1 ticked"',
    );
  });
});

describe("ApprovalCard — the master chat's own ask card (2026-11-29)", () => {
  const MASTER = "feedfeedfeedfeedfeedfeedfeedfeed";
  const renderAsk = (
    over: {
      conversationId?: string;
      schema?: Record<string, unknown>;
      requester?: { sessionId: string; ancestorSessionId: string } | null;
      status?: "pending" | "responded";
      response?: { action: "accept" | "decline"; content?: Record<string, unknown> } | null;
    } = {},
  ) => {
    const client = new QueryClient();
    client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: MASTER, waiting: 0, unseen: false });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApprovalCard
            elicitationId="elic_ask"
            message="Written by the master chat"
            phase="pre_tool_use"
            policyName="claude_native_permission"
            contentPreview=""
            requestedSchema={over.schema ?? askSchema(undefined, { session: true })}
            status={over.status ?? "pending"}
            response={over.response ?? null}
            conversationId={over.conversationId ?? MASTER}
            requester={over.requester ?? null}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("draws the ask card in the master chat, with no Reject", () => {
    renderAsk();
    expect(screen.getByTestId("ae-ask-card")).toBeDefined();
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("keeps the plain Question with Dismiss in another chat or for a mirrored prompt", () => {
    renderAsk({ conversationId: "0123456789abcdef0123456789abcdef" });
    expect(screen.queryByTestId("ae-ask-card")).toBeNull();
    expect(screen.getByTestId("approval-card-choices")).toBeDefined();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDefined();
    cleanup();
    renderAsk({ requester: { sessionId: "conv_child", ancestorSessionId: MASTER } });
    expect(screen.queryByTestId("ae-ask-card")).toBeNull();
  });

  it("never lets an ask block draw the checked question card, nor the reverse", () => {
    renderAsk({
      schema: changed(
        askSchema(undefined, { session: true }),
        (card) => void (card.kind = "question"),
      ),
    });
    expect(screen.queryByTestId("ae-question-card")).toBeNull();
    expect(screen.queryByTestId("ae-ask-card")).toBeNull();
    cleanup();
    renderAsk({ schema: cardSchema() });
    expect(screen.queryByTestId("ae-ask-card")).toBeNull();
  });

  it("folds an answered ask to one line", () => {
    renderAsk({
      status: "responded",
      response: { action: "accept", content: { choice: "Upload now" } },
    });
    expect(screen.getByTestId("ae-ask-answered").textContent).toContain('You picked "Upload now"');
  });

  it("sends typed words as the answer, alone and once, and shows them on the answered card (2026-12-21)", () => {
    const submitSpy = vi.fn();
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    const schema = askSchema(undefined, { session: true, typed: true });
    renderAsk({ schema });
    fireEvent.change(screen.getByTestId("ae-typed-answer-box"), { target: { value: "Friday" } });
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    fireEvent.click(screen.getByTestId("ae-typed-answer-send"));
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy.mock.calls[0].slice(0, 3)).toEqual([
      "elic_ask",
      "accept",
      { typed_answer: "Friday" },
    ]);
    cleanup();
    renderAsk({
      schema,
      status: "responded",
      response: { action: "accept", content: { typed_answer: "Friday" } },
    });
    expect(screen.getByTestId("ae-ask-answered").textContent).toContain("You typed: Friday");
    cleanup();
    renderAsk();
    expect(screen.queryByTestId("ae-typed-answer")).toBeNull();
  });
});

describe("ApprovalCard — the master chat's queue card (2026-11-30)", () => {
  const MASTER = "feedfeedfeedfeedfeedfeedfeedfeed";
  const renderQueue = (
    over: {
      conversationId?: string;
      requester?: { sessionId: string; ancestorSessionId: string } | null;
    } = {},
  ) => {
    const client = new QueryClient();
    client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: MASTER, waiting: 0, unseen: false });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApprovalCard
            elicitationId="elic_queue"
            message="Master chat"
            phase="pre_tool_use"
            policyName="claude_native_permission"
            contentPreview=""
            requestedSchema={queueSchema()}
            status="pending"
            response={null}
            conversationId={over.conversationId ?? MASTER}
            requester={over.requester ?? null}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("draws the queue card in the registered master chat, with no Reject", () => {
    renderQueue();
    expect(screen.getByTestId("ae-queue-card")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("never draws it in another chat or for a mirrored child prompt", () => {
    renderQueue({ conversationId: "0123456789abcdef0123456789abcdef" });
    expect(screen.queryByTestId("ae-queue-card")).toBeNull();
    cleanup();
    renderQueue({ requester: { sessionId: "conv_child", ancestorSessionId: MASTER } });
    expect(screen.queryByTestId("ae-queue-card")).toBeNull();
  });
});

describe("ApprovalCard — slots full ask", () => {
  const SLOTS =
    "Slots full: 1 of 1 taken. Run this as the 2nd? 1. Alpha (elapsed 1h) To park one instead, the longest running: Alpha. Accept to run it as overflow, or decline, then park one in the Parking Lot or flip one to review.";

  it("lays the slot cap ask out as a decision with the buttons under the question", () => {
    render(
      <ApprovalCard
        elicitationId="elic_slots"
        message={SLOTS}
        phase="request"
        policyName="ae_slot_cap"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.getByRole("button", { name: /run as overflow/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /decline/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^approve/i })).toBeNull();
    expect(screen.getByTestId("ae-slots-full-toggle").textContent).toBe("Show the holding slot");
  });

  it("lays out the ask when the engine put the policy name in front of it", () => {
    render(
      <ApprovalCard
        elicitationId="elic_slots_prefixed"
        message={`ae_slot_cap: ${SLOTS}`}
        phase="request"
        policyName="ae_slot_cap"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.getByTestId("ae-slots-full")).toBeDefined();
    expect(screen.getByRole("button", { name: /run as overflow/i })).toBeDefined();
  });

  it("leaves a request ask that is not the slot cap as it was", () => {
    render(
      <ApprovalCard
        elicitationId="elic_rabbit"
        message="Is this still on topic?"
        phase="request"
        policyName="rabbit_hole"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.getByText("Is this still on topic?")).toBeDefined();
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject/i })).toBeDefined();
    expect(screen.queryByTestId("ae-slots-full")).toBeNull();
  });

  it("keeps the old card for slot-shaped text from another policy or with a form", () => {
    const { rerender } = render(
      <ApprovalCard
        elicitationId="elic_other"
        message={SLOTS}
        phase="request"
        policyName="some_mcp_server"
        contentPreview=""
        requestedSchema={{}}
        status="pending"
        response={null}
      />,
    );
    expect(screen.queryByTestId("ae-slots-full")).toBeNull();
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDefined();
    rerender(
      <ApprovalCard
        elicitationId="elic_form"
        message={SLOTS}
        phase="request"
        policyName="ae_slot_cap"
        contentPreview=""
        requestedSchema={{
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
        }}
        status="pending"
        response={null}
      />,
    );
    expect(screen.queryByTestId("ae-slots-full")).toBeNull();
  });
});

describe("ApprovalCard explain more", () => {
  const question = {
    elicitationId: "elic_explain",
    message: "Claude has a question",
    phase: "pre_tool_use",
    contentPreview: "",
    requestedSchema: {},
    askUserQuestion: {
      questions: [{ question: "Deploy now?", multiSelect: false, options: [{ label: "Yes" }] }],
    },
  };

  it("submits a decline that carries the explain more feedback", () => {
    const submitSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: submitSpy } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    render(
      <ApprovalCard
        {...question}
        policyName="claude_native_permission"
        status="pending"
        response={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Explain more" }));

    expect(submitSpy).toHaveBeenCalledExactlyOnceWith(
      "elic_explain",
      "decline",
      { feedback: AE_EXPLAIN_MORE_FEEDBACK },
      { source: "card" },
    );
  });

  it.each(["cursor_native_permission", "agy_native_ask_question"])(
    "has no button on a %s question, whose decline carries no feedback",
    (policyName) => {
      render(
        <ApprovalCard {...question} policyName={policyName} status="pending" response={null} />,
      );
      expect(screen.queryByTestId("ask-user-question-explain-more")).toBeNull();
    },
  );

  it("says more detail was asked for once answered", () => {
    render(
      <ApprovalCard
        {...question}
        policyName="claude_native_permission"
        status="responded"
        response={{ action: "decline", content: { feedback: AE_EXPLAIN_MORE_FEEDBACK } }}
      />,
    );
    expect(screen.getByText("Asked for more detail")).toBeDefined();
    expect(screen.queryByText("Rejected")).toBeNull();
  });

  it.each([
    [
      "a plan card",
      "claude_native_permission",
      { askUserQuestion: undefined, exitPlanMode: { plan: "# Plan" } },
      "Plan rejected",
    ],
    ["a Cursor question card", "cursor_native_permission", {}, "Rejected"],
  ])("keeps the rejected label on %s", (_name, policyName, over, label) => {
    render(
      <ApprovalCard
        {...question}
        {...over}
        policyName={policyName}
        status="responded"
        response={{ action: "decline", content: { feedback: AE_EXPLAIN_MORE_FEEDBACK } }}
      />,
    );
    expect(screen.getByText(label)).toBeDefined();
    expect(screen.queryByText("Asked for more detail")).toBeNull();
  });
});

describe("ApprovalCard: choice cards share the question frame (2026-12-01)", () => {
  const NOTE = "Please ship the build tonight.\nSecond line of the note.";
  const sendSchema = {
    type: "object",
    properties: {
      choice: {
        type: "string",
        enum: ["Send it", "Do not send"],
        title: 'Send this note to "Chat A"?',
      },
    },
    required: ["choice"],
  };
  const sendMessage = `ae asks: To: "Chat A", a session this chat did not start.\n\n${NOTE}\n\nQuestion: Send this note to "Chat A"?`;
  const spy = () => {
    const fn = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ submitApproval: fn } as Partial<
      ReturnType<typeof useChatStore.getState>
    >);
    return fn;
  };
  const card = (over: Record<string, unknown> = {}) => (
    <ApprovalCard
      elicitationId="elic_s"
      message={sendMessage}
      phase="elicitation"
      policyName="mcp_elicitation"
      toolName="mcp:ae"
      contentPreview=""
      requestedSchema={sendSchema}
      status="pending"
      response={null}
      {...over}
    />
  );
  const enumSchema = (values: string[], names?: string[]) => ({
    type: "object",
    properties: { choice: { type: "string", enum: values, enumNames: names, title: "Pick" } },
    required: ["choice"],
  });

  it("shows who asks, the whole note plain, the question, and no Dismiss", () => {
    render(card());
    expect(screen.getByTestId("approval-card-from").textContent).toBe("From MCP server ae");
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain(NOTE);
    expect(screen.getByText('Send this note to "Chat A"?', { selector: "p" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("sends exactly SEND_IT and DO_NOT_SEND as accept with the field", () => {
    const fn = spy();
    render(card());
    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    expect(fn).toHaveBeenCalledExactlyOnceWith(
      "elic_s",
      "accept",
      { choice: "Send it" },
      { source: "card" },
    );
    cleanup();
    const fn2 = spy();
    render(card());
    fireEvent.click(screen.getByRole("button", { name: "Do not send" }));
    expect(fn2).toHaveBeenCalledExactlyOnceWith(
      "elic_s",
      "accept",
      { choice: "Do not send" },
      { source: "card" },
    );
  });

  it("strips the prefix only for the server the tool name names", () => {
    render(card({ toolName: "mcp:other" }));
    expect(screen.queryByTestId("approval-card-from")).toBeNull();
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("ae asks: To:");
  });

  it("draws one Dismiss for choices that do not decline; it sends a plain decline", () => {
    const fn = spy();
    render(
      card({
        message: "Continue?",
        toolName: null,
        requestedSchema: enumSchema(["Yes", "Later"]),
      }),
    );
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(fn).toHaveBeenCalledExactlyOnceWith("elic_s", "decline", undefined, { source: "card" });
  });

  it("keeps Dismiss when a label only sounds like a no", () => {
    render(
      card({
        message: "Go?",
        toolName: null,
        requestedSchema: enumSchema(["go", "stop here"], ["Don't worry, go ahead", "Stop here"]),
      }),
    );
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDefined();
  });

  it("puts a 6,000 character message with no marker line in the reading box", () => {
    const long = "word ".repeat(1200);
    render(card({ message: long, toolName: null, requestedSchema: enumSchema(["Yes", "Later"]) }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("word word");
    expect(screen.getByText("Pick", { selector: "p" })).toBeDefined();
  });

  it("answers as one line with the question and a toggle that reopens the note", () => {
    render(
      card({
        status: "responded",
        response: { action: "accept", content: { choice: "Send it" } },
      }),
    );
    expect(screen.getByText('Send this note to "Chat A"?')).toBeDefined();
    expect(screen.getByText("Send it")).toBeDefined();
    expect(screen.queryByTestId("ask-user-question-reading")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show what you read" }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain(NOTE);
  });

  it("reads a plain decline as Dismissed, not Rejected", () => {
    render(card({ status: "responded", response: { action: "decline" } }));
    expect(screen.getByText("Dismissed, no answer given")).toBeDefined();
    expect(screen.queryByText("Rejected")).toBeNull();
  });

  it("a card rebuilt with no message has no toggle", () => {
    render(
      card({
        message: "",
        status: "responded",
        response: { action: "accept", content: { choice: "Send it" } },
      }),
    );
    expect(screen.queryByRole("button", { name: "Show what you read" })).toBeNull();
    expect(screen.getByText("Send it")).toBeDefined();
  });

  it("reads a plain Cancel on a Cursor question card as Dismissed", () => {
    render(
      <ApprovalCard
        elicitationId="elic_cur"
        message="Cursor has a question"
        phase="pre_tool_use"
        policyName="cursor_native_permission"
        contentPreview=""
        requestedSchema={{}}
        askUserQuestion={{
          questions: [{ question: "Deploy now?", multiSelect: false, options: [{ label: "Yes" }] }],
        }}
        status="responded"
        response={{ action: "decline" }}
      />,
    );
    expect(screen.getByText("Dismissed, no answer given")).toBeDefined();
  });
});

describe("ApprovalCard: plan card frame (2026-12-01)", () => {
  const plan = "# Plan\n\n" + "- a step\n".repeat(80);
  const props = {
    elicitationId: "elic_p",
    message: "Claude wants to call **ExitPlanMode**",
    phase: "pre_tool_use",
    policyName: "claude_native_permission",
    contentPreview: "",
    requestedSchema: {},
    exitPlanMode: { plan },
    allowAllEdits: true,
  };

  it("puts the plan in a capped box, then the question and three tiles with their lines", () => {
    render(<ApprovalCard {...props} status="pending" response={null} />);
    const box = screen.getByTestId("ask-user-question-reading");
    expect(box.className).toContain("max-h-[min(65vh,40rem)]");
    expect(screen.getByText("Go ahead with this plan?")).toBeDefined();
    expect(screen.getByText("Claude edits files without asking each time.")).toBeDefined();
    expect(screen.getByText("You approve every file change.")).toBeDefined();
    expect(screen.getByText("Opens a box to say what should change.")).toBeDefined();
    expect(screen.queryByText(/finished planning/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("answers as one line that reopens the plan", () => {
    render(
      <ApprovalCard
        {...props}
        status="responded"
        response={{ action: "decline", content: { feedback: "Split it." } }}
      />,
    );
    expect(screen.getByText("Plan rejected")).toBeDefined();
    expect(screen.getByTestId("plan-rejection-feedback").textContent).toContain("Split it.");
    expect(screen.getByRole("button", { name: "Show what you read" })).toBeDefined();
  });
});

describe("ApprovalCard: review round 1 (2026-12-01)", () => {
  const schema = (values: string[], names?: string[], extra: Record<string, unknown> = {}) => ({
    type: "object",
    properties: {
      choice: { type: "string", enum: values, enumNames: names, title: "Pick", ...extra },
    },
    required: ["choice"],
  });
  const choiceCard = (over: Record<string, unknown> = {}) => (
    <ApprovalCard
      elicitationId="elic_r1"
      message="Continue?"
      phase="elicitation"
      policyName="mcp_elicitation"
      toolName="mcp:ae"
      contentPreview=""
      requestedSchema={schema(["Yes", "Later"])}
      status="pending"
      response={null}
      {...over}
    />
  );

  it("keeps the tiles reachable under a 6,000 character question line", () => {
    const message = `note\nQuestion: ${"x".repeat(6000)}`;
    render(choiceCard({ message }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("x".repeat(6000));
    expect(screen.getByText("Pick", { selector: "p" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Yes" })).toBeDefined();
  });

  it("puts a 6,000 character field description in the capped box, not above the tiles", () => {
    const description = "d".repeat(6000);
    render(choiceCard({ requestedSchema: schema(["Yes", "Later"], undefined, { description }) }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain(description);
    expect(screen.getByTestId("approval-card-choices").textContent).not.toContain(description);
  });

  it("shows a long question once when its title is the message itself", () => {
    // AE's servers send the message as the field title too (ask_user, ask_card).
    const reading = `**Plan**\n- ${"r".repeat(400)}`;
    const text = `${reading}\n\nQuestion: Build it?`;
    const extra = { title: text };
    render(
      choiceCard({
        message: `ae asks: ${text}`,
        requestedSchema: schema(["Build it", "Hold"], undefined, extra),
      }),
    );
    const box = screen.getByTestId("ask-user-question-reading").textContent ?? "";
    expect(box.split("r".repeat(400))).toHaveLength(2);
    expect(box).not.toContain("Question: Build it?");
    expect(screen.getByText("Build it?", { selector: "p" })).toBeDefined();
    const tiles = screen.getByTestId("approval-card-choices");
    expect(tiles.textContent).not.toContain("r".repeat(400));
    const legend = tiles.querySelector("legend");
    expect(legend?.className).toContain("sr-only");
    expect(legend?.textContent).toBe("Build it?");
    expect(legend?.contains(screen.getByRole("button", { name: "Dismiss" }))).toBe(false);
  });

  it("names the tiles by the question when a long title joined the reading", () => {
    const title = "t".repeat(300);
    render(choiceCard({ requestedSchema: schema(["Yes", "Later"], undefined, { title }) }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain(title);
    const tiles = screen.getByTestId("approval-card-choices");
    expect(tiles.textContent).not.toContain(title);
    expect(tiles.querySelector("legend")?.textContent).toBe("Continue?");
  });

  it("keeps a Question line from another MCP server inside the reading", () => {
    render(choiceCard({ toolName: "mcp:other", message: "other asks: arg\nQuestion: X" }));
    expect(screen.getByTestId("ask-user-question-reading").textContent).toContain("Question: X");
    expect(screen.getByText("Pick", { selector: "p" })).toBeDefined();
  });

  it("names the question by its id-keyed answer and keeps the reading toggle", () => {
    render(
      <ApprovalCard
        elicitationId="elic_id"
        message="Claude has a question"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{}}
        askUserQuestion={{
          questions: [
            {
              id: "deploy",
              question: "Reading text.\nQuestion: Deploy now?",
              multiSelect: false,
              options: [{ label: "Yes" }],
            },
          ],
        }}
        status="responded"
        response={{ action: "accept", content: { deploy: "Yes" } }}
      />,
    );
    expect(screen.getByText("Deploy now?")).toBeDefined();
    expect(screen.queryByText("deploy")).toBeNull();
    expect(screen.getByRole("button", { name: "Show what you read" })).toBeDefined();
  });

  it("cuts a long answer inside its row, with the whole text as its title", () => {
    const answer = "A very long choice label ".repeat(8).trim();
    render(
      choiceCard({
        requestedSchema: schema(["a", "b"], [answer, "Short"]),
        status: "responded",
        response: { action: "accept", content: { choice: "a" } },
      }),
    );
    const cell = screen.getByTitle(answer);
    expect(cell.className).toContain("truncate");
    expect(cell.className).toContain("max-w-full");
  });

  it("still names who asked on an answered choice card from a sub-agent", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <TooltipProvider>
            {choiceCard({
              status: "responded",
              response: { action: "accept", content: { choice: "Yes" } },
              requester: { sessionId: "conv_child", ancestorSessionId: "conv_parent" },
            })}
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("approval-card-requester")).toBeDefined();
  });

  it("does not read a prompt that expired unanswered as Dismissed", () => {
    render(
      choiceCard({
        status: "responded",
        response: { action: "auto_resolved", reason: "unanswered" },
      }),
    );
    expect(screen.queryByText("Dismissed, no answer given")).toBeNull();
  });

  it("does not read a decline that carries feedback as Dismissed", () => {
    render(
      choiceCard({
        status: "responded",
        response: { action: "decline", content: { feedback: "no thanks" } },
      }),
    );
    expect(screen.queryByText("Dismissed, no answer given")).toBeNull();
  });

  it("does not read a decline that carries a reason as Dismissed", () => {
    render(choiceCard({ status: "responded", response: { action: "decline", reason: "x" } }));
    expect(screen.queryByText("Dismissed, no answer given")).toBeNull();
  });

  it("says how many more questions a Cancel set aside", () => {
    render(
      <ApprovalCard
        elicitationId="elic_two"
        message="Claude has questions"
        phase="pre_tool_use"
        policyName="claude_native_permission"
        contentPreview=""
        requestedSchema={{}}
        askUserQuestion={{
          questions: [
            { question: "First?", multiSelect: false, options: [{ label: "Yes" }] },
            { question: "Second?", multiSelect: false, options: [{ label: "Yes" }] },
          ],
        }}
        status="responded"
        response={{ action: "decline" }}
      />,
    );
    expect(screen.getByText("First? and 1 more")).toBeDefined();
  });

  it("gives a Dismiss to a label that says Do not send over another value", () => {
    render(
      choiceCard({
        message: "Go?",
        toolName: null,
        requestedSchema: schema(["go", "keep"], ["Do not send", "Keep"]),
      }),
    );
    // The exact-value rule reads the value, so a label alone does not decline.
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDefined();
  });

  it("treats a bare mcp: tool name as no server", () => {
    render(choiceCard({ toolName: "mcp:", message: " asks: Go?" }));
    expect(screen.queryByTestId("approval-card-from")).toBeNull();
  });

  it("re-enables the plan tiles when a failed submit puts the card back to pending", () => {
    const plan = { exitPlanMode: { plan: "# Plan" } };
    const base = {
      elicitationId: "elic_plan_retry",
      message: "m",
      phase: "pre_tool_use",
      policyName: "claude_native_permission",
      contentPreview: "",
      requestedSchema: {},
      onSubmit: vi.fn(),
      ...plan,
    };
    const { rerender } = render(<ApprovalCard {...base} status="pending" response={null} />);
    fireEvent.click(screen.getByRole("button", { name: /yes, ask before each edit/i }));
    expect(
      screen.getByRole("button", { name: /yes, ask before each edit/i }).hasAttribute("disabled"),
    ).toBe(true);
    // The store flips the card to answered at once, and back to pending if the POST fails.
    rerender(<ApprovalCard {...base} status="responded" response={{ action: "accept" }} />);
    rerender(<ApprovalCard {...base} status="pending" response={null} />);
    expect(
      screen.getByRole("button", { name: /yes, ask before each edit/i }).hasAttribute("disabled"),
    ).toBe(false);
  });
});
