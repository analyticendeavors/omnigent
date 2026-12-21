// AE: the owner's own words on a choice pop-up (omnigent-ae, 2026-12-21).
//
// A pop-up that offers answer tiles also takes a typed answer. There are two kinds:
//   - "answer": the asking tool declared the typed field beside its one choice (ask_user
//     does), so the words go back in that field and the tool gets them as its answer.
//   - "decline": the form takes only its listed values (another tool's yes or no), so the
//     words can never be one of them. The pop-up is declined and the words go to the chat as
//     the owner's next message. Typing never accepts anything.
//
// Kept out of the component files (the thin-fork rule): the card and the tiles share it.

import { withApprovalSource } from "@/lib/aeApprovalSource";
import { aeComposerInsert } from "@/lib/aeComposerInsert";
import { useChatStore } from "@/store/chatStore";

/** The property a tool declares beside its one choice to take typed words (mcp.py TYPED_FIELD). */
export const AE_TYPED_FIELD = "typed_answer";

/** The most characters a typed answer may have; the server cuts at the same count. */
export const AE_TYPED_MAX = 2000;

export type AeTypedMode = "answer" | "decline";

/** What the tiles need to draw the reply box: which kind, and where the words go. */
export interface AeTypedSend {
  mode: AeTypedMode;
  onSend: (words: string) => void;
}

/** Whether a schema property is the typed field: optional plain text with no listed values. */
export function aeIsTypedProp(
  name: string,
  prop: { type?: string; enum?: unknown },
  required: boolean,
): boolean {
  return name === AE_TYPED_FIELD && prop.type === "string" && prop.enum === undefined && !required;
}

/** Typed words made ready to send: trimmed and cut to the limit, or "" when blank. */
export function aeTypedWords(raw: string): string {
  return Array.from(raw.trim()).slice(0, AE_TYPED_MAX).join("");
}

const SERVER = /^mcp:([\w.-]{1,64})$/;

/**
 * The chat message that carries typed words after their pop-up was declined. It names the
 * asking server and never repeats the pop-up's own text: that text comes from a tool, and a
 * chat message speaks with the owner's voice.
 */
export function aeTypedLine(toolName: string | null | undefined, words: string): string {
  const server = SERVER.exec(toolName ?? "")?.[1];
  const from = server ? `the ${server} pop-up` : "your pop-up";
  return `Typed answer to ${from}, which I declined: ${words}`;
}

// Words that went to the chat after a decline, by pop-up id. The server keeps no content on a
// decline, so the folded line can say what was typed only while this page lives.
const declinedWords = new Map<string, string>();

/** What the folded line of an answered pop-up says about typed words, or null when none. */
export function aeTypedAnswered(
  elicitationId: string,
  response: { action?: string; content?: Record<string, unknown> | null } | null | undefined,
): string | null {
  if (!response) return null;
  const typed = response.content?.[AE_TYPED_FIELD];
  if (response.action === "accept" && typeof typed === "string" && typed.trim()) {
    return `You typed: ${typed.trim()}`;
  }
  const words = response.action === "decline" ? declinedWords.get(elicitationId) : undefined;
  return words ? `Declined. You typed: ${words}` : null;
}

/**
 * Decline a pop-up in the main transcript and hand the owner's words to that chat as a message.
 * The decline goes first: when the server refuses it the card is pending again, nothing is
 * sent, and the words go back in the message box.
 */
export async function aeTypedDecline(opts: {
  elicitationId: string;
  toolName?: string | null;
  words: string;
}): Promise<void> {
  const { elicitationId, toolName, words } = opts;
  const store = useChatStore.getState();
  const sessionId = store.conversationId;
  if (!sessionId) return;
  declinedWords.set(elicitationId, words);
  await store.submitApproval(elicitationId, "decline", undefined, withApprovalSource("card"));
  const now = useChatStore.getState();
  // A refused decline rolls the card back to pending; a chat no longer in view cannot be read.
  const refused =
    now.conversationId === sessionId &&
    now.blocks.some(
      (b) =>
        b.type === "elicitation" && b.elicitationId === elicitationId && b.status === "pending",
    );
  if (refused) {
    declinedWords.delete(elicitationId);
    aeComposerInsert(words);
    return;
  }
  now.enqueueFor(sessionId, aeTypedLine(toolName, words));
}

/**
 * The reply box a choice pop-up gets, or undefined for none. An "answer" pop-up takes typed
 * words on every surface. A "decline" pop-up takes them only in its own chat's main
 * transcript: the words become that chat's next message, and the inbox, a side chat and a
 * helper's mirrored pop-up cannot queue one for it.
 */
export function aeTypedFor(
  mode: AeTypedMode | undefined,
  opts: { inOwnChat: boolean; answer: (words: string) => void; decline: (words: string) => void },
): AeTypedSend | undefined {
  if (mode === "answer") return { mode, onSend: opts.answer };
  if (mode === "decline" && opts.inOwnChat) return { mode, onSend: opts.decline };
  return undefined;
}
