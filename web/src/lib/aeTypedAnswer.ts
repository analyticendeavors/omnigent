// AE: the owner's own words on a choice pop-up. Kept out of the component files (the
// thin-fork rule): the card and the tiles share it.

import { withApprovalSource } from "@/lib/aeApprovalSource";
import type { ElicitationBlock } from "@/lib/blocks";
import { useChatStore } from "@/store/chatStore";

/** The property a tool declares beside its one choice to take typed words (mcp.py TYPED_FIELD). */
export const AE_TYPED_FIELD = "typed_answer";

/** The most characters a typed answer may have; the server cuts at the same count. */
export const AE_TYPED_MAX = 2000;

/**
 * Where typed words go. "answer": the tool declared the typed field, so it gets the words
 * as its answer. "decline": the form takes only its listed values, so the pop-up is declined
 * and the words become the chat's next message. Typing never accepts anything.
 */
export type AeTypedMode = "answer" | "decline";

/** What the tiles need to draw the reply box: which kind, where the words go, and a kept draft. */
export interface AeTypedSend {
  mode: AeTypedMode;
  onSend: (words: string) => void;
  draft?: string;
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

/**
 * The chat message that carries typed words after their pop-up was declined. It holds the
 * owner's words only: the pop-up's text and its server's name come from a tool.
 */
export function aeTypedLine(words: string): string {
  return `Typed answer to your pop-up, which I declined: ${words}`;
}

const KEPT = 50;

/** Keep `value` under `key`, dropping the oldest entry past the cap. */
function keep(map: Map<string, string>, key: string, value: string): void {
  map.delete(key);
  map.set(key, value);
  const oldest = map.size > KEPT ? map.keys().next().value : undefined;
  if (oldest !== undefined) map.delete(oldest);
}

// Words sent from a pop-up, by pop-up id: a refused answer shows them in the reply box again.
const drafts = new Map<string, string>();
// Words that went to the chat after a decline. The server keeps no content on a decline, so
// the folded line can say what was typed only while this page lives.
const declinedWords = new Map<string, string>();

/** What the folded line of an answered pop-up says about typed words, or null when none. */
export function aeTypedAnswered(
  elicitationId: string,
  response: { action?: string; content?: Record<string, unknown> | null } | null | undefined,
  mode: AeTypedMode | undefined,
): string | null {
  if (!response) return null;
  const typed = mode === "answer" ? response.content?.[AE_TYPED_FIELD] : undefined;
  if (response.action === "accept" && typeof typed === "string" && typed.trim()) {
    return `You typed: ${typed.trim()}`;
  }
  const words = response.action === "decline" ? declinedWords.get(elicitationId) : undefined;
  return words ? `Declined. You typed: ${words}` : null;
}

type ChatBlocks = Pick<ReturnType<typeof useChatStore.getState>, "blocks" | "conversationId">;

/** Whether the pop-up belongs to the chat in view, and not to a helper whose prompt it shows. */
function aeTypedOwn(state: ChatBlocks, elicitationId: string): boolean {
  const block = state.blocks.find(
    (b): b is ElicitationBlock => b.type === "elicitation" && b.elicitationId === elicitationId,
  );
  if (!block || state.conversationId === null) return false;
  return !block.targetSessionId || block.targetSessionId === state.conversationId;
}

/** Hook form of the own-chat check, for the card. */
export function useAeTypedOwnChat(elicitationId: string): boolean {
  return useChatStore((s) => aeTypedOwn(s, elicitationId));
}

/**
 * Decline the chat's own pop-up, then hand the owner's words to that chat as a message. The
 * words are queued only once the server took the decline; a refused one sends nothing.
 */
export async function aeTypedDecline(opts: {
  elicitationId: string;
  words: string;
}): Promise<void> {
  const { elicitationId, words } = opts;
  const store = useChatStore.getState();
  const sessionId = store.conversationId;
  if (sessionId === null || !aeTypedOwn(store, elicitationId)) return;
  keep(declinedWords, elicitationId, words);
  const taken = await store.submitApproval(
    elicitationId,
    "decline",
    undefined,
    withApprovalSource("card"),
  );
  if (!taken) {
    // The card is pending again, in whichever chat it lives; its reply box shows the draft.
    declinedWords.delete(elicitationId);
    return;
  }
  drafts.delete(elicitationId);
  useChatStore.getState().enqueueFor(sessionId, aeTypedLine(words));
}

/**
 * The reply box a choice pop-up gets, or undefined for none. An "answer" pop-up takes typed
 * words on every surface; a "decline" pop-up only in its own chat's main transcript, since
 * no other surface can queue a message for the asking chat.
 */
export function aeTypedFor(
  mode: AeTypedMode | undefined,
  opts: {
    elicitationId: string;
    inOwnChat: boolean;
    answer: (words: string) => void;
    decline: (words: string) => void;
  },
): AeTypedSend | undefined {
  if (mode === undefined || (mode === "decline" && !opts.inOwnChat)) return undefined;
  const send = mode === "answer" ? opts.answer : opts.decline;
  return {
    mode,
    draft: drafts.get(opts.elicitationId),
    onSend: (words) => {
      keep(drafts, opts.elicitationId, words);
      send(words);
    },
  };
}
