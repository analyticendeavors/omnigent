// Cmd/Ctrl+Enter accepts the newest pending accept/decline prompt; skips
// already-responded prompts and AskUserQuestion (which needs an explicit
// choice); platform-aware (only ⌘ on macOS, only Ctrl on Win/Linux); ignores
// bare Enter, Alt/Shift-modified Enter, and a chord landing in a text field
// that holds a draft (a send intent, not a verdict).

import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submitApproval = vi.fn();
let blocks: Record<string, unknown>[] = [];
vi.mock("@/store/chatStore", () => ({
  useChatStore: { getState: () => ({ blocks, submitApproval }) },
}));

import { useApproveHotkey } from "./useApproveHotkey";

/** Dispatch a keydown that reaches window from body (default: Cmd+Enter). */
function press(
  mods: Partial<Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">> = {
    metaKey: true,
  },
  key = "Enter",
): void {
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods }),
  );
}

beforeEach(() => {
  submitApproval.mockClear();
  blocks = [];
});
afterEach(() => {
  blocks = [];
});

describe("useApproveHotkey", () => {
  // A real block carries a phase and a preview; summarizeApproval reads both, and throws without a phase.
  const pending = {
    type: "elicitation",
    elicitationId: "e1",
    status: "pending",
    phase: "tool_call",
    contentPreview: 'Write({"file_path":"/tmp/a.txt","content":"x"})',
  };

  const FIELD_SCHEMA = {
    type: "object",
    properties: { branch: { type: "string" } },
    required: ["branch"],
  };

  it("never accepts a family child's prompt it cannot show, and does not reach past it", () => {
    blocks = [
      { ...pending, elicitationId: "own" },
      {
        ...pending,
        elicitationId: "child",
        targetSessionId: "conv_child",
        familyChild: { title: "Halcyon" },
      },
    ];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).toHaveBeenCalledTimes(1);
    expect(submitApproval).toHaveBeenCalledWith("own", "accept", undefined, { source: "hotkey" });
    submitApproval.mockClear();
    blocks = [blocks[1]];
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("does not accept a prompt that asks for fields", () => {
    // The card disables Submit until the required fields are answered. A
    // keystroke that accepts anyway walks around that gate and sends the
    // server none of what it asked for.
    blocks = [{ ...pending, requestedSchema: FIELD_SCHEMA }];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("does not reach past a form to accept an older binary prompt", () => {
    // The newest prompt is the one on screen. Accepting an older one while
    // someone fills in a form approves something they cannot see.
    blocks = [
      { type: "elicitation", elicitationId: "old", status: "pending" },
      { ...pending, elicitationId: "form", requestedSchema: FIELD_SCHEMA },
    ];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("still accepts a bare consent prompt that names no fields", () => {
    blocks = [{ ...pending, requestedSchema: { type: "object" } }];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).toHaveBeenCalledWith("e1", "accept", undefined, { source: "hotkey" });
  });

  it("Cmd+Enter accepts the pending approval (macOS)", () => {
    blocks = [pending];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).toHaveBeenCalledWith("e1", "accept", undefined, { source: "hotkey" });
  });

  it("Ctrl+Enter accepts on Windows/Linux", () => {
    blocks = [pending];
    renderHook(() => useApproveHotkey(false));
    press({ ctrlKey: true });
    expect(submitApproval).toHaveBeenCalledWith("e1", "accept", undefined, { source: "hotkey" });
  });

  it("ignores Ctrl+Enter on macOS (only ⌘↵ fires there)", () => {
    blocks = [pending];
    renderHook(() => useApproveHotkey(true));
    press({ ctrlKey: true });
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("accepts the most recent pending approval", () => {
    blocks = [
      { ...pending, elicitationId: "old" },
      { type: "text" },
      { ...pending, elicitationId: "new" },
    ];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).toHaveBeenCalledWith("new", "accept", undefined, { source: "hotkey" });
  });

  it("ignores already-responded prompts", () => {
    blocks = [{ type: "elicitation", elicitationId: "e1", status: "responded" }];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("skips AskUserQuestion (needs an explicit choice)", () => {
    blocks = [{ type: "elicitation", elicitationId: "q1", status: "pending", askUserQuestion: {} }];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("ignores bare Enter and Alt/Shift-modified Enter", () => {
    blocks = [pending];
    renderHook(() => useApproveHotkey(true));
    press({}); // bare Enter
    press({ metaKey: true, shiftKey: true });
    press({ metaKey: true, altKey: true });
    expect(submitApproval).not.toHaveBeenCalled();
  });

  it("does not accept from a textarea holding a draft (send intent)", () => {
    // The user was typing when the prompt appeared. Ctrl+Enter is their
    // send chord (the ONLY one under the Mod+Enter preference); it must
    // never resolve a prompt that mounted moments earlier.
    blocks = [pending];
    renderHook(() => useApproveHotkey(false));
    const ta = document.createElement("textarea");
    ta.value = "deploying the fix, hold on";
    document.body.appendChild(ta);
    try {
      ta.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(submitApproval).not.toHaveBeenCalled();
    } finally {
      ta.remove();
    }
  });

  it("does not accept from an empty field marked as holding a draft (attachments/mentions)", () => {
    // A draft isn't only text: pending attachments or @-mentions make the
    // composer sendable with an empty value, and it advertises that via
    // data-has-draft. The chord is still a send intent there, not a verdict.
    blocks = [pending];
    renderHook(() => useApproveHotkey(false));
    const ta = document.createElement("textarea");
    ta.dataset.hasDraft = "true";
    document.body.appendChild(ta);
    try {
      ta.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(submitApproval).not.toHaveBeenCalled();
    } finally {
      ta.remove();
    }
  });

  it("still accepts from a focused checkbox (its constant value is not a draft)", () => {
    // A checkbox's value defaults to "on" without any user composition; a
    // chord from there is a verdict, not a send intent, and must not be
    // suppressed by the drafting guard.
    blocks = [pending];
    renderHook(() => useApproveHotkey(false));
    const box = document.createElement("input");
    box.type = "checkbox";
    document.body.appendChild(box);
    try {
      box.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(submitApproval).toHaveBeenCalledWith("e1", "accept", undefined, { source: "hotkey" });
    } finally {
      box.remove();
    }
  });

  it("still accepts from an empty text field (no draft, no send intent)", () => {
    // Post-send, focus can legitimately sit in the cleared composer; an
    // empty field carries no draft, so the chord keeps meaning "approve".
    blocks = [pending];
    renderHook(() => useApproveHotkey(false));
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    try {
      ta.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(submitApproval).toHaveBeenCalledWith("e1", "accept", undefined, { source: "hotkey" });
    } finally {
      ta.remove();
    }
  });
});

describe("useApproveHotkey skips destructive and cut-off cards", () => {
  const base = {
    type: "elicitation",
    status: "pending",
    message: "",
    phase: "tool_call",
    policyName: "p",
    requestedSchema: {},
  };
  const destructive = {
    ...base,
    elicitationId: "d",
    contentPreview: 'Bash({"command":"rm -rf build"})',
  };
  const cutOff = {
    ...base,
    elicitationId: "c",
    contentPreview: 'Bash({"command":"ls',
    contentTruncated: true,
  };
  const write = {
    ...base,
    elicitationId: "w",
    contentPreview: 'Write({"file_path":"/tmp/a.txt","content":"x"})',
  };

  it("does nothing with a destructive card newest", () => {
    blocks = [destructive];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });
  it("does nothing with a cut-off card newest", () => {
    blocks = [cutOff];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });
  it("still approves a write card", () => {
    blocks = [write];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).toHaveBeenCalledWith("w", "accept", undefined, { source: "hotkey" });
  });
  it("does nothing with a destructive card newest and an older write card pending", () => {
    blocks = [write, destructive];
    renderHook(() => useApproveHotkey(true));
    press();
    expect(submitApproval).not.toHaveBeenCalled();
  });
});
