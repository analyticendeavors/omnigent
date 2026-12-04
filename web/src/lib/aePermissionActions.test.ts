import { describe, expect, it } from "vitest";
import { aePermissionActions, aePermissionQuestion } from "./aePermissionActions";

const base = {
  kind: "command" as const,
  approveOnce: false,
  codexCommand: false,
  hasExecPolicyAmendment: false,
  codexPersistModes: [] as string[],
  allowAutoMode: false,
  allowAllEdits: false,
  rememberTarget: null,
};
const keys = (i: Parameters<typeof aePermissionActions>[0]) =>
  aePermissionActions(i).tiles.map((t) => t.key);

describe("aePermissionActions", () => {
  it("offers Approve alone on a plain card, in each kind's words", () => {
    const { tiles, rejectComponentId } = aePermissionActions(base);
    expect(tiles).toEqual([
      {
        key: "approve",
        label: "Approve",
        shortLabel: "Approve",
        description: "Runs this command once.",
        componentId: "approval.approve",
      },
    ]);
    expect(rejectComponentId).toBe("approval.reject");
    expect(aePermissionActions({ ...base, kind: "edit" }).tiles[0]?.description).toBe(
      "Makes this edit once.",
    );
    expect(aePermissionActions({ ...base, kind: "tool" }).tiles[0]?.description).toBe(
      "Allows this one request.",
    );
  });
  it("lists every extra in today's button order with its ids", () => {
    const out = aePermissionActions({
      ...base,
      codexPersistModes: ["session", "always"],
      allowAutoMode: true,
      allowAllEdits: true,
      rememberTarget: "Bash",
      rememberNote: "Won't ask again for any Bash call for the rest of this session",
    });
    expect(out.tiles.map((t) => [t.key, t.label, t.componentId])).toEqual([
      ["approve", "Approve", "approval.approve"],
      ["session", "Approve for this session", "approval.approve_session"],
      ["always", "Always allow", "approval.approve_always"],
      ["auto_mode", "Approve & switch to auto mode", "approval.approve_auto_mode"],
      ["allow_edits", "Accept & allow all edits", "approval.approve_allow_edits"],
      ["remember", "Approve & don't ask again for Bash", "approval.approve_remember"],
    ]);
    const remember = out.tiles[5];
    expect(remember?.testId).toBe("approval-card-remember");
    expect(remember?.description).toContain("any Bash call");
  });
  it("gives every tile a short label for the one-row buttons", () => {
    const out = aePermissionActions({
      ...base,
      codexPersistModes: ["session", "always"],
      allowAutoMode: true,
      allowAllEdits: true,
      rememberTarget: "Bash",
    });
    expect(out.tiles.map((t) => t.shortLabel)).toEqual([
      "Approve",
      "This session",
      "Always allow",
      "Auto mode",
      "All edits",
      "Don't ask again",
    ]);
  });
  it("drops every extra on a destructive or cut card", () => {
    const out = aePermissionActions({
      ...base,
      approveOnce: true,
      allowAutoMode: true,
      allowAllEdits: true,
      rememberTarget: "Bash",
      codexPersistModes: ["session", "always"],
    });
    expect(out.tiles).toHaveLength(1);
    expect(out.tiles[0]).toMatchObject({
      key: "approve_once",
      label: "Approve once",
      componentId: "approval.approve_once",
      description: "Runs this command once. Nothing is remembered.",
    });
    expect(out.rejectComponentId).toBe("approval.reject");
    expect(
      aePermissionActions({ ...base, kind: "edit", approveOnce: true }).tiles[0]?.description,
    ).toBe("Makes this edit once. Nothing is remembered.");
    expect(
      aePermissionActions({ ...base, kind: "tool", approveOnce: true }).tiles[0]?.description,
    ).toBe("Allows this one request. Nothing is remembered.");
  });
  it("gives a Codex command card its own ids and a Reject with none", () => {
    const codex = { ...base, codexCommand: true };
    expect(keys(codex)).toEqual(["codex_approve"]);
    expect(aePermissionActions(codex).tiles[0]?.componentId).toBe("approval.approve_command");
    expect(aePermissionActions(codex).rejectComponentId).toBeUndefined();
    const withRule = { ...codex, hasExecPolicyAmendment: true };
    expect(keys(withRule)).toEqual(["codex_approve", "codex_remember"]);
    expect(aePermissionActions(withRule).tiles[1]?.componentId).toBe(
      "approval.approve_command_remember",
    );
    expect(aePermissionActions({ ...codex, approveOnce: true }).rejectComponentId).toBe(
      "approval.reject",
    );
  });
});

describe("aePermissionQuestion", () => {
  it("names the ask in one fixed line", () => {
    expect(aePermissionQuestion({ kind: "command" })).toBe("Run this command?");
    expect(aePermissionQuestion({ kind: "edit" })).toBe("Make this edit?");
    expect(aePermissionQuestion({ kind: "tool", title: "Github: merge" })).toBe(
      "Allow this tool call?",
    );
    expect(aePermissionQuestion({ kind: "tool" })).toBe("Approve this request?");
  });
});
