// What each permission tile and button sends, pinned by accessible name (omnigent-ae, 2026-12-01).
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";
import { ApprovalCard } from "./ApprovalCard";

const submit = vi.fn().mockResolvedValue(undefined);
const bash = (obj: Record<string, unknown>) => `Bash(${JSON.stringify(obj)})`;
const CARD = { source: "card" };

function renderCard(contentPreview: string, extra: Record<string, unknown> = {}) {
  render(
    <ApprovalCard
      elicitationId="elic_click"
      message="Claude wants to call **Bash**"
      phase="pre_tool_use"
      policyName="claude_native_permission"
      contentPreview={contentPreview}
      requestedSchema={{}}
      status="pending"
      response={null}
      {...extra}
    />,
  );
}

const WRITE_EXTRAS = {
  rememberScope: { tool: "Bash" },
  allowAutoMode: true,
  allowAllEdits: true,
  codexPersistModes: ["session", "always"],
};

beforeEach(() => {
  submit.mockClear();
  useChatStore.setState({ submitApproval: submit } as Partial<
    ReturnType<typeof useChatStore.getState>
  >);
});

describe("what a permission card sends", () => {
  it.each([
    ["Approve", "accept", undefined, CARD],
    ["Approve for this session", "accept", undefined, { persist: "session", source: "card" }],
    ["Always allow", "accept", undefined, { persist: "always", source: "card" }],
    ["Approve & switch to auto mode", "accept", { allow_auto_mode: true }, CARD],
    ["Accept & allow all edits", "accept", { allow_all_edits: true }, CARD],
    ["Approve & don't ask again for Bash", "accept", { remember: true }, CARD],
    ["Reject", "decline", undefined, CARD],
  ])("write card: %s", (name, action, content, meta) => {
    renderCard(bash({ command: "pnpm install" }), WRITE_EXTRAS);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(submit).toHaveBeenCalledWith("elic_click", action, content, meta);
  });

  it.each([
    ["Approve once", "accept"],
    ["Reject", "decline"],
  ])("destructive card: %s", (name, action) => {
    renderCard(bash({ command: "rm -rf ~/x" }), WRITE_EXTRAS);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(submit).toHaveBeenCalledWith("elic_click", action, undefined, CARD);
  });

  it.each([
    ["Approve once", "accept"],
    ["Reject", "decline"],
  ])("cut card: %s", (name, action) => {
    renderCard(bash({ command: "ls" }), { ...WRITE_EXTRAS, contentTruncated: true });
    expect(screen.getAllByRole("button", { name })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(submit).toHaveBeenCalledWith("elic_click", action, undefined, CARD);
  });

  it("read row: Approve and Reject", () => {
    renderCard(bash({ command: "git status", description: "Show status" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve: Show status" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject: Show status" }));
    expect(submit).toHaveBeenNthCalledWith(1, "elic_click", "accept", undefined, CARD);
    expect(submit).toHaveBeenNthCalledWith(2, "elic_click", "decline", undefined, CARD);
  });

  describe("Codex command card", () => {
    const codex = {
      phase: "codex_command_approval",
      policyName: "codex_native_command_approval",
      codexCommand: {
        command: "pytest -q",
        cwd: "~/project",
        reason: null,
        execPolicyAmendment: ["pytest"],
      },
    };
    it.each([
      ["Approve", "accept", undefined],
      ["Approve and remember", "accept", { execpolicy_amendment: ["pytest"] }],
      ["Reject", "decline", undefined],
    ])("%s", (name, action, content) => {
      renderCard("", codex);
      expect(screen.getByTestId("codex-command-actions")).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name }));
      expect(submit).toHaveBeenCalledWith("elic_click", action, content, CARD);
    });
    it("Reject has no component id, Approve has its own", () => {
      renderCard("", codex);
      expect(
        screen.getByRole("button", { name: "Reject" }).getAttribute("data-component-id"),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Approve" }).getAttribute("data-component-id"),
      ).toBe("approval.approve_command");
    });
  });

  it("has one Reject and no tile named Reject on a pending write card", () => {
    renderCard(bash({ command: "pnpm install" }), WRITE_EXTRAS);
    expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(1);
    expect(document.querySelectorAll('[data-ae-choice-index][aria-label="Reject"]')).toHaveLength(
      0,
    );
  });
});
