import { beforeEach, describe, expect, it, vi } from "vitest";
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

type Blocks = ReturnType<typeof useChatStore.getState>["blocks"];
const block = (id: string, status: "pending" | "responded", targetSessionId?: string) =>
  [{ type: "elicitation", elicitationId: id, status, targetSessionId }] as unknown as Blocks;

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
  it("carries the owner's words and no text a tool wrote", () => {
    expect(aeTypedLine("Use the staging repo")).toBe(
      "Typed answer to your pop-up, which I declined: Use the staging repo",
    );
  });
});

describe("aeTypedFor", () => {
  const answer = vi.fn();
  const decline = vi.fn();
  beforeEach(() => {
    answer.mockReset();
    decline.mockReset();
  });

  it("sends an answer pop-up's words back on every surface", () => {
    const typed = aeTypedFor("answer", { elicitationId: "f1", inOwnChat: false, answer, decline });
    expect(typed?.mode).toBe("answer");
    typed?.onSend("Medium");
    expect(answer).toHaveBeenCalledExactlyOnceWith("Medium");
    expect(decline).not.toHaveBeenCalled();
  });

  it("offers decline with words only in the pop-up's own chat", () => {
    const own = aeTypedFor("decline", { elicitationId: "f2", inOwnChat: true, answer, decline });
    own?.onSend("No, use staging");
    expect(decline).toHaveBeenCalledExactlyOnceWith("No, use staging");
    expect(
      aeTypedFor("decline", { elicitationId: "f2", inOwnChat: false, answer, decline }),
    ).toBeUndefined();
    expect(
      aeTypedFor(undefined, { elicitationId: "f2", inOwnChat: true, answer, decline }),
    ).toBeUndefined();
  });

  it("keeps the sent words as the draft of that pop-up only", () => {
    const opts = { elicitationId: "f3", inOwnChat: true, answer, decline };
    expect(aeTypedFor("answer", opts)?.draft).toBeUndefined();
    aeTypedFor("answer", opts)?.onSend("Say F2 or larger");
    expect(aeTypedFor("answer", opts)?.draft).toBe("Say F2 or larger");
    expect(aeTypedFor("answer", { ...opts, elicitationId: "f4" })?.draft).toBeUndefined();
  });

  it("keeps drafts for the newest pop-ups only", () => {
    const send = (id: string) =>
      aeTypedFor("answer", { elicitationId: id, inOwnChat: true, answer, decline })?.onSend(id);
    for (let i = 0; i <= 50; i += 1) send(`cap${i}`);
    const draftOf = (id: string) =>
      aeTypedFor("answer", { elicitationId: id, inOwnChat: true, answer, decline })?.draft;
    expect(draftOf("cap0")).toBeUndefined();
    expect(draftOf("cap50")).toBe("cap50");
  });
});

describe("aeTypedAnswered", () => {
  it("reads typed words from an accepted answer of a pop-up that offered the typed field", () => {
    const content = { [AE_TYPED_FIELD]: " Say F2 " };
    expect(aeTypedAnswered("e1", { action: "accept", content }, "answer")).toBe(
      "You typed: Say F2",
    );
    expect(aeTypedAnswered("e1", { action: "decline", content }, "answer")).toBeNull();
    expect(
      aeTypedAnswered("e1", { action: "accept", content: { choice: "Go" } }, "answer"),
    ).toBeNull();
    expect(
      aeTypedAnswered("e1", { action: "accept", content: { [AE_TYPED_FIELD]: " " } }, "answer"),
    ).toBeNull();
    expect(aeTypedAnswered("e1", null, "answer")).toBeNull();
  });

  it("does not call a tile's value typed when the choice itself is named like the typed field", () => {
    const content = { [AE_TYPED_FIELD]: "Small" };
    expect(aeTypedAnswered("e1", { action: "accept", content }, "decline")).toBeNull();
    expect(aeTypedAnswered("e1", { action: "accept", content }, undefined)).toBeNull();
  });
});

describe("aeTypedDecline", () => {
  const enqueueFor = vi.fn();
  beforeEach(() => enqueueFor.mockReset());

  it("declines first, then queues the words as the chat's next message", async () => {
    const order: string[] = [];
    const submitApproval = vi.fn(async () => {
      order.push("decline");
      return true;
    });
    enqueueFor.mockImplementation(() => order.push("message"));
    useChatStore.setState({
      conversationId: "s1",
      blocks: block("e9", "pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e9", words: "Use staging" });
    expect(submitApproval).toHaveBeenCalledExactlyOnceWith("e9", "decline", undefined, {
      source: "card",
    });
    expect(enqueueFor).toHaveBeenCalledExactlyOnceWith(
      "s1",
      "Typed answer to your pop-up, which I declined: Use staging",
    );
    expect(order).toEqual(["decline", "message"]);
    expect(aeTypedAnswered("e9", { action: "decline" }, "decline")).toBe(
      "Declined. You typed: Use staging",
    );
  });

  it("sends nothing when the server refuses the decline", async () => {
    const submitApproval = vi.fn(async () => false);
    useChatStore.setState({
      conversationId: "s1",
      blocks: block("e8", "pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e8", words: "Keep these" });
    expect(enqueueFor).not.toHaveBeenCalled();
    expect(aeTypedAnswered("e8", { action: "decline" }, "decline")).toBeNull();
  });

  it("sends nothing when the decline is refused after the owner moved to another chat", async () => {
    // The refusal lands while chat s2 is in view: the words must not go to s1 or s2.
    const submitApproval = vi.fn(async () => {
      useChatStore.setState({ conversationId: "s2", blocks: [] });
      return false;
    });
    useChatStore.setState({
      conversationId: "s1",
      blocks: block("e7", "pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e7", words: "Keep these" });
    expect(enqueueFor).not.toHaveBeenCalled();
  });

  it("queues for the asking chat when the decline lands after the owner moved on", async () => {
    const submitApproval = vi.fn(async () => {
      useChatStore.setState({ conversationId: "s2", blocks: [] });
      return true;
    });
    useChatStore.setState({
      conversationId: "s1",
      blocks: block("e6", "pending"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e6", words: "Use staging" });
    expect(enqueueFor).toHaveBeenCalledExactlyOnceWith(
      "s1",
      "Typed answer to your pop-up, which I declined: Use staging",
    );
  });

  it("does nothing for a helper's pop-up, an unknown pop-up, or with no chat open", async () => {
    const submitApproval = vi.fn(async () => true);
    useChatStore.setState({
      conversationId: "lead",
      blocks: block("e5", "pending", "child"),
      submitApproval,
      enqueueFor,
    });
    await aeTypedDecline({ elicitationId: "e5", words: "x" });
    await aeTypedDecline({ elicitationId: "missing", words: "x" });
    useChatStore.setState({ conversationId: null });
    await aeTypedDecline({ elicitationId: "e5", words: "x" });
    expect(submitApproval).not.toHaveBeenCalled();
    expect(enqueueFor).not.toHaveBeenCalled();
  });
});
