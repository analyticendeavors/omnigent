// The tiles of a permission card and its one question (omnigent-ae, 2026-12-01). Pure data:
// the card maps each `key` to the handler it always called, so what a click sends is unchanged.

import type { ApprovalSummary } from "./aeApprovalSummary";

export interface AePermissionTileSpec {
  key: string;
  label: string;
  /** What the one-row button shows; the full label and description stay in its tooltip. */
  shortLabel?: string;
  description: string;
  componentId: string;
  testId?: string;
}

export interface AePermissionActionsInput {
  kind: ApprovalSummary["kind"];
  /** Destructive or cut off: Approve once is the only way to say yes. */
  approveOnce: boolean;
  codexCommand: boolean;
  hasExecPolicyAmendment: boolean;
  codexPersistModes: readonly string[];
  allowAutoMode: boolean;
  allowAllEdits: boolean;
  /** The host or tool a "don't ask again" would cover. */
  rememberTarget: string | null;
  /** The scope warning shown on the remember tile. */
  rememberNote?: string;
}

const ONCE = {
  command: "Runs this command once",
  edit: "Makes this edit once",
  tool: "Allows this one request",
};

export function aePermissionActions(i: AePermissionActionsInput): {
  tiles: AePermissionTileSpec[];
  rejectComponentId: string | undefined;
} {
  if (i.approveOnce) {
    return {
      tiles: [
        {
          key: "approve_once",
          label: "Approve once",
          shortLabel: "Approve once",
          description: `${ONCE[i.kind]}. Nothing is remembered.`,
          componentId: "approval.approve_once",
        },
      ],
      rejectComponentId: "approval.reject",
    };
  }
  const tiles: AePermissionTileSpec[] = [];
  if (i.codexCommand) {
    tiles.push({
      key: "codex_approve",
      label: "Approve",
      shortLabel: "Approve",
      description: "Runs this command once.",
      componentId: "approval.approve_command",
    });
    if (i.hasExecPolicyAmendment) {
      tiles.push({
        key: "codex_remember",
        label: "Approve and remember",
        shortLabel: "Remember",
        description: "Codex stops asking for commands that start the same way.",
        componentId: "approval.approve_command_remember",
      });
    }
    return { tiles, rejectComponentId: undefined };
  }
  tiles.push({
    key: "approve",
    label: "Approve",
    shortLabel: "Approve",
    description: `${ONCE[i.kind]}.`,
    componentId: "approval.approve",
  });
  if (i.codexPersistModes.includes("session")) {
    tiles.push({
      key: "session",
      label: "Approve for this session",
      shortLabel: "This session",
      description: "Stops asking for this tool until the session ends.",
      componentId: "approval.approve_session",
    });
  }
  if (i.codexPersistModes.includes("always")) {
    tiles.push({
      key: "always",
      label: "Always allow",
      shortLabel: "Always allow",
      description: "Stops asking for this tool, now and in later sessions.",
      componentId: "approval.approve_always",
    });
  }
  if (i.allowAutoMode) {
    tiles.push({
      key: "auto_mode",
      label: "Approve & switch to auto mode",
      shortLabel: "Auto mode",
      description: "Claude reviews later tool requests itself for the rest of this session.",
      componentId: "approval.approve_auto_mode",
    });
  }
  if (i.allowAllEdits) {
    tiles.push({
      key: "allow_edits",
      label: "Accept & allow all edits",
      shortLabel: "All edits",
      description: "Claude edits files without asking for the rest of this session.",
      componentId: "approval.approve_allow_edits",
    });
  }
  if (i.rememberTarget) {
    tiles.push({
      key: "remember",
      label: `Approve & don't ask again for ${i.rememberTarget}`,
      shortLabel: "Don't ask again",
      description: i.rememberNote ?? "",
      componentId: "approval.approve_remember",
      testId: "approval-card-remember",
    });
  }
  return { tiles, rejectComponentId: "approval.reject" };
}

/** The one short line above the tiles. */
export function aePermissionQuestion(summary: Pick<ApprovalSummary, "kind" | "title">): string {
  if (summary.kind === "command") return "Run this command?";
  if (summary.kind === "edit") return "Make this edit?";
  if (summary.kind === "tool" && summary.title) return "Allow this tool call?";
  return "Approve this request?";
}
