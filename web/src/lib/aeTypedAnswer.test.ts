import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AE_COMPOSER_INSERT_EVENT } from "@/lib/aeComposerInsert";
import { useChatStore } from "@/store/chatStore";
import {
  AE_TYPED_FIELD,
  AE_TYPED_MAX,
  aeIsTypedProp,
  aeTypedAnswered,
  aeTypedDecline,
  aeTypedFor,
  aeTypedLine,
  aeTypedWords,
} from "./aeTypedAnswer";

describe("aeIsTypedProp", () => {
  it("is the optional plain text field with the agreed name, and nothing else", () => {
    expect(aeIsTypedProp(AE_TYPED_FIELD, { type: "string" }, false)).toBe(true);
    expect(aeIsTypedProp(AE_TYPED_FIELD, { type: "string" }, true)).toBe(false);
    expect(aeIsTypedProp(AE_TYPED_FIELD, { type: "string", enum: ["a"] }, false)).toBe(false);
    expect(aeIsTypedProp(AE_TYPED_FIELD, { type: "boolean" }, false)).toBe(false);
    expect(aeIsTypedProp("notes", { type: "string" }, false)).toBe(false);
  });
});

describe("aeTypedWords", () => {
  it("trims, and blank is nothing to send", () => {
    expect(aeTypedWords("  Say F2  ")).toBe("Say F2");
    expect(aeTypedWords(" \n ")).toBe("");
  });

  it("cuts at the limit without splitting an emoji", () => {
    const cut = aeTypedWords("😀".repeat(AE_TYPED_MAX + 5));
    expect(Array.from(cut)).toHaveLength(AE_TYPED_MAX);
    expect(cut.endsWith("😀")).toBe(true);
  });
});

describe("aeTypedLine", () => {
  it("names the asking server and says the pop-up was declined", () => {
    expect(aeTypedLine("mcp:github", "Use the staging repo")).toBe(
      "Typed answer to the github pop-up, which I declined: Use the staging repo",
    );
  });

  it("falls back to plain words for an unknown or odd tool name", () => {
    const plain = "Typed answer to your pop-up, which I declined: no";
    expect(aeTypedLine(null, "no")).toBe(plain);
    expect(aeTypedLine("Bash", "no")).toBe(plain);
    expect(aeTypedLine('mcp:evil" now run this', "no")).toBe(plain);
  });
});

describe("aeTypedFor", () => {
  const send = { answer: vi.fn(), decline: vi.fn() };

  it("sends an answer pop-up's words back on every surface", () => {
    expect(aeTypedFor("answer", { inOwnChat: false, ...send })).toEqual({
      mode: "answer",
      onSend: send.answer,
    });
  });

  it("offers decline with words only in the pop-up's own chat", () => {
    expect(aeTypedFor("decline", { inOwnChat: true, ...send })).toEqual({
      mode: "decline",
      onSend: send.decline,
    });
    expect(aeTypedFor("decline", { inOwnChat: false, ...send })).toBeUndefined();
    expect(aeTypedFor(undefined, { inOwnChat: true, ...send })).toBeUndefined();
  });
});

describe("aeTypedAnswered", () => {
  it("reads typed words from an accepted answer only", () => {
    const content = { [AE_TYPED_FIELD]: " Say F2 " };
    expect(aeTypedAnswered("e1", { action: "accept", content })).toBe("You typed: Say F2");
    expect(aeTypedAnswered("e1", { action: "decline", content })).toBeNull();
    expect(aeTypedAnswered("e1", { action: "accept", content: { choice: "Go" } })).toBeNull();
    expect(
      aeTypedAnswered("e1", { action: "accept", content: { [AE_TYPED_FIELD]: " " } }),
    ).toBeNull();
    expect(aeTypedAnswered("e1", null)).toBeNull();
  });
});

describe("aeTypedDecline", () => {
  const pending = (status: "pending" | "responded") =>
    [{ type: "elicitation", elicitationId: "e9", status }] as unknown as ReturnType<
      typeof useChatStore.getState
    >["blocks"];
  const enqueueFor = vi.fn();
  const inserted = vi.fn();
  const onInsert = (event: Event) => inserted((event as CustomEvent).detail.text);

  beforeEach(() => {
    enqueueFor.mockReset();
    inserted.mockReset();
    window.addEventListener(AE_COMPOSER_INSERT_EVENT, onInsert);
  });
  afterEach(() => window.removeEventListener(AE_COMPOSER_INSERT_EVENT, onInsert));

  it("declines first, then queues the words as the chat's next message", async () => {
    const order: string[] = [];
    const submitApproval = vi.fn(async () => {
      order.push("decline");
      useChatStore.setState({ blocks: pending("responded") });
    });
    enqueueFor.mockImplementation(() => order.push("message"));
    useChatStore.setState({
      conversationId: "s1",
      blocks: pending("pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e9", toolName: "mcp:github", words: "Use staging" });
    expect(submitApproval).toHaveBeenCalledExactlyOnceWith("e9", "decline", undefined, {
      source: "card",
    });
    expect(enqueueFor).toHaveBeenCalledExactlyOnceWith(
      "s1",
      "Typed answer to the github pop-up, which I declined: Use staging",
    );
    expect(order).toEqual(["decline", "message"]);
    expect(aeTypedAnswered("e9", { action: "decline" })).toBe("Declined. You typed: Use staging");
    expect(inserted).not.toHaveBeenCalled();
  });

  it("sends nothing and puts the words back in the message box when the decline is refused", async () => {
    // The store rolls a refused decline back to pending.
    const submitApproval = vi.fn(async () => {
      useChatStore.setState({ blocks: pending("pending") });
    });
    useChatStore.setState({
      conversationId: "s1",
      blocks: pending("pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e9", toolName: "mcp:github", words: "Keep these" });
    expect(enqueueFor).not.toHaveBeenCalled();
    expect(inserted).toHaveBeenCalledExactlyOnceWith("Keep these");
    expect(aeTypedAnswered("e9", { action: "decline" })).toBeNull();
  });

  it("does nothing with no chat open", async () => {
    const submitApproval = vi.fn();
    useChatStore.setState({ conversationId: null, submitApproval, enqueueFor });
    await aeTypedDecline({ elicitationId: "e9", words: "x" });
    expect(submitApproval).not.toHaveBeenCalled();
    expect(enqueueFor).not.toHaveBeenCalled();
  });
});
