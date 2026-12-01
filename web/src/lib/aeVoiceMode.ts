// Voice mode: one switch for hands-free talking. A small per-chat store (on, phase,
// whether the speaker is talking, how to speak a line), the spoken option matcher
// for question cards, and the call that tells the server to add the spoken-style line.

import { useSyncExternalStore } from "react";
import {
  type AskUserQuestionPayload,
  castAskUserQuestionPayload,
  parseAskUserQuestionPreview,
} from "./askUserQuestion";
import { aeSplitReading } from "./aeReadFirst";
import { notePlayback } from "./aeVoiceEcho";
import { holdVoiceAudioSession, releaseVoiceAudioHold } from "./aeAudioSession";
import { logVoice } from "./aeVoiceLog";
import { withBasePath } from "./basePath";
import type { AnyBlock, ElicitationBlock } from "./blocks";
import { authenticatedFetch } from "./identity";

/** Quiet time after a finished sentence before the draft is sent. */
export const GRACE_MS = 2000;
/**
 * The same pause when the mic uses server dictation (iPhone, iPad): the server already waited
 * 1.6 s of silence before it finalized, so a second 2 s wait only adds dead air.
 */
export const SERVER_STT_GRACE_MS = 1000;
/** Gap after the last spoken sentence before the mic comes back. */
export const RESUME_MS = 100;

export type VoicePhase =
  | "off"
  | "starting"
  | "listening"
  | "paused"
  | "unavailable"
  | "thinking"
  | "speaking"
  /** A pending approval card (such as the session limit) waits for a spoken answer. */
  | "approval"
  /** The new-chat page holds a spoken message until the chat can be created. */
  | "preparing"
  /** The new-chat page gave up waiting for the chat to be ready. */
  | "stalled";

/** What the composer mic exposes so Voice mode can start and stop it. */
export interface AeMicController {
  start: () => void;
  stop: () => void;
  /** Withdraws a pending start, then starts again (runs inside a tap). */
  restart: () => void;
  isListening: () => boolean;
  /** Which path a start is on right now: only the browser one can be stuck inside a tap. */
  startPath: () => "browser" | "server";
  /** Which recognizer the live take really uses; "browser" when no server take is running. */
  takePath?: () => "browser" | "server";
  /** The assistant's voice is playing (or just stopped): the mic's stall detector ignores it. */
  setAssistantAudible?: (audible: boolean) => void;
}

export interface VoiceSnapshot {
  on: boolean;
  phase: VoicePhase;
  /** The speaker is talking (published by the speaker button). */
  speaking: boolean;
  /** Speaks one line through the chat's voice (registered by the speaker button). */
  speak: ((text: string) => void) | null;
  /** The person tapped to stop a reply: nothing more is spoken until the next send. */
  barged: boolean;
  /** Audio is really playing (not just queued or being made). */
  playing: boolean;
  /** The sentence being spoken right now; "" when nothing is. */
  caption: string;
  /** The browser refused to play the reply; a tap plays it. */
  blocked: boolean;
}

const KEY = "omnigent:ae-voice-mode:";

function getItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setItem(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // A storage failure must not break the composer.
  }
}

export function readVoiceMode(chatId: string): boolean {
  return getItem(KEY + chatId) === "true";
}

export function writeVoiceMode(chatId: string, on: boolean): void {
  setItem(KEY + chatId, on ? "true" : null);
}

const states = new Map<string, VoiceSnapshot>();
const listeners = new Set<() => void>();
const OFF: VoiceSnapshot = {
  on: false,
  phase: "off",
  speaking: false,
  speak: null,
  barged: false,
  playing: false,
  caption: "",
  blocked: false,
};

export function getVoiceSnapshot(chatId: string | null): VoiceSnapshot {
  if (chatId === null) return OFF;
  let state = states.get(chatId);
  if (!state) {
    const on = readVoiceMode(chatId);
    state = { ...OFF, on, phase: on ? "starting" : "off" };
    states.set(chatId, state);
  }
  return state;
}

function patch(chatId: string, next: Partial<VoiceSnapshot>): void {
  const prev = getVoiceSnapshot(chatId);
  const merged = { ...prev, ...next };
  if ((Object.keys(merged) as (keyof VoiceSnapshot)[]).every((k) => merged[k] === prev[k])) return;
  states.set(chatId, merged);
  listeners.forEach((cb) => cb());
}

export function subscribeVoice(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useVoiceSnapshot(chatId: string | null): VoiceSnapshot {
  return useSyncExternalStore(
    subscribeVoice,
    () => getVoiceSnapshot(chatId),
    () => OFF,
  );
}

/** Forget every chat's state; for tests. */
export function resetVoiceStore(): void {
  states.clear();
  listeners.forEach((cb) => cb());
}

/** Wait before the one retry of a label write that failed. */
export const POST_RETRY_MS = 2000;

async function postOnce(chatId: string, on: boolean): Promise<boolean> {
  const ok = await postRaw(chatId, on);
  logVoice(ok ? "label ok" : "label fail");
  return ok;
}

async function postRaw(chatId: string, on: boolean): Promise<boolean> {
  try {
    const response = await authenticatedFetch(
      withBasePath(`/v1/ae/sessions/${encodeURIComponent(chatId)}/voice`),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on }),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

/** Tell the server, which adds the spoken-style line to each message while it is on. */
export async function postVoiceLabel(chatId: string, on: boolean): Promise<void> {
  if (await postOnce(chatId, on)) return;
  await new Promise<void>((resolve) => {
    setTimeout(resolve, POST_RETRY_MS);
  });
  // The switch may have moved on while waiting: write what it says now.
  await postOnce(chatId, getVoiceSnapshot(chatId).on);
}

/** Once per chat, make the server's label agree with this browser's switch. */
export function syncVoiceLabel(chatId: string, labelOn: boolean): void {
  if (getVoiceSnapshot(chatId).on !== labelOn)
    void postVoiceLabel(chatId, getVoiceSnapshot(chatId).on);
}

export function setVoiceOn(chatId: string, on: boolean): void {
  logVoice(on ? "voice on" : "voice off");
  writeVoiceMode(chatId, on);
  patch(chatId, { on, phase: on ? "starting" : "off", barged: false });
  void postVoiceLabel(chatId, on);
  // End clears a refused reply and the queue through the speakers' stop().
  if (!on) stopVoice(chatId);
}

export function setVoicePhase(chatId: string, phase: VoicePhase): void {
  patch(chatId, { phase });
}

/** A tap on the speaker while it talks: stop, and stay quiet until the next send. */
export function setVoiceBarged(chatId: string, barged: boolean): void {
  patch(chatId, { barged });
}

export function setVoiceSpeaking(chatId: string, speaking: boolean): void {
  patch(chatId, { speaking });
  // Nothing queued means nothing plays.
  if (!speaking) setVoicePlaying(chatId, false);
}

/** Audio really started or stopped playing; the echo guard's window follows it. */
export function setVoicePlaying(chatId: string, playing: boolean): void {
  notePlayback(playing);
  patch(chatId, { playing });
}

export function setVoiceCaption(chatId: string, caption: string): void {
  patch(chatId, { caption });
}

export function setVoiceBlocked(chatId: string, blocked: boolean): void {
  patch(chatId, { blocked });
}

// New-chat page: the Voice button arms this flag, and the chat the page creates next
// opens with Voice mode on. Module state, because the chat does not exist yet.
let voiceArmed = false;

export function armVoiceForNextChat(): void {
  voiceArmed = true;
  // The audio session is held for the chat the page creates; its Voice hook adopts the hold.
  holdVoiceAudioSession();
}

export function disarmVoiceForNextChat(): void {
  // After takeVoiceArm the flag is already clear and the created chat owns the hold.
  if (!voiceArmed) return;
  voiceArmed = false;
  releaseVoiceAudioHold();
}

/** True once when the flag was armed; clears it. */
export function takeVoiceArm(): boolean {
  const was = voiceArmed;
  voiceArmed = false;
  return was;
}

// Each chat's stop function, registered by its speaker button; kept out of the snapshot.
const stops = new Map<string, () => void>();

export function registerVoiceStop(chatId: string | null, stop: () => void): () => void {
  if (chatId === null) return () => {};
  stops.set(chatId, stop);
  return () => {
    if (stops.get(chatId) === stop) stops.delete(chatId);
  };
}

/** Stops the chat's reply through its registered speaker; nothing when none is registered. */
export function stopVoice(chatId: string): void {
  stops.get(chatId)?.();
}

export function registerVoiceSpeaker(chatId: string, speak: (text: string) => void): () => void {
  patch(chatId, { speak });
  return () => {
    if (getVoiceSnapshot(chatId).speak === speak) patch(chatId, { speak: null });
  };
}

// Spoken option matching

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};
const NUMBER_SPOKEN = [
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
];
const STOP_WORDS = new Set([
  "do",
  "just",
  "so",
  "ok",
  "okay",
  "yes",
  "yeah",
  "the",
  "a",
  "an",
  "it",
  "this",
  "that",
  "to",
  "of",
  "and",
  "i",
  "me",
  "my",
  "please",
  "option",
  "number",
  "choice",
  "pick",
  "choose",
  "select",
  "go",
  "with",
  "want",
  "ill",
  "take",
  "lets",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

const NEGATORS = new Set(["not", "dont", "no", "never", "cant", "wont"]);

function isNumberToken(t: string, count: number): boolean {
  const n = ORDINAL_WORDS[t] ?? (/^\d+$/.test(t) ? Number(t) : NUMBER_WORDS[t]);
  return n !== undefined && n >= 1 && n <= count;
}

function numberIn(tokens: string[], count: number): number | null {
  // Only a short utterance made of nothing but number words counts: "no one has access yet"
  // and "first check the logs" are sentences, not picks. "none" is not a number.
  const content = tokens.filter((t) => !STOP_WORDS.has(t));
  if (content.length === 0 || content.length > 4) return null;
  if (!content.every((t) => isNumberToken(t, count))) return null;
  // "the second one" holds both an ordinal and a bare number word: the ordinal wins.
  for (const t of content) {
    const n = ORDINAL_WORDS[t];
    if (n !== undefined) return n - 1;
  }
  for (const t of content) {
    const n = /^\d+$/.test(t) ? Number(t) : NUMBER_WORDS[t];
    if (n !== undefined) return n - 1;
  }
  return null;
}

/** Whether the word at *at* has "not", "don't", "no" or "never" within the two words before it. */
function negatedAt(tokens: string[], at: number): boolean {
  return tokens.slice(Math.max(0, at - 2), at).some((t) => NEGATORS.has(t));
}

/** Where the label's words sit in the utterance, or -1; a negated place does not count. */
function phraseAt(haystack: string[], needle: string[]): number {
  if (needle.length === 0) return -1;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((w, j) => haystack[i + j] === w) && !negatedAt(haystack, i)) return i;
  }
  return -1;
}

/**
 * The index of the option a spoken answer names, or null. Order: a label said
 * whole, then a number or ordinal ("two", "2", "the first one", "option two"),
 * then a label whose every word was said, then a short answer made only of one
 * label's words ("force it" for "Force it when the image lands"). A label said
 * after "not", "don't", "no" or "never" is not a pick.
 */
export function matchSpokenOption(transcript: string, labels: readonly string[]): number | null {
  const said = words(transcript);
  if (said.length === 0 || labels.length === 0) return null;
  const parts = labels.map(words);

  let whole = -1;
  parts.forEach((p, i) => {
    if (phraseAt(said, p) >= 0 && (whole < 0 || p.length > parts[whole].length)) whole = i;
  });
  if (whole >= 0) return whole;

  const numbered = numberIn(said, labels.length);
  if (numbered !== null) return numbered;

  const all = parts.flatMap((p, i) =>
    p.length > 0 &&
    p.every((w) => said.includes(w)) &&
    !p.some((w) => negatedAt(said, said.indexOf(w)))
      ? [i]
      : [],
  );
  if (all.length > 0) {
    const longest = Math.max(...all.map((i) => parts[i].length));
    const top = all.filter((i) => parts[i].length === longest);
    return top.length === 1 ? top[0] : null;
  }

  const content = said.filter((w) => !STOP_WORDS.has(w));
  if (content.length === 0 || said.length > 4 || said.some((w) => NEGATORS.has(w))) return null;
  const subset = parts.flatMap((p, i) => (content.every((w) => p.includes(w)) ? [i] : []));
  return subset.length === 1 ? subset[0] : null;
}

/** Several options at once, for a multi-select card ("one and three", "force it, hold it"). */
export function matchSpokenOptions(transcript: string, labels: readonly string[]): number[] {
  const found = new Set<number>();
  for (const segment of transcript.split(/,|\band\b|\bplus\b|\balso\b/i)) {
    const index = matchSpokenOption(segment, labels);
    if (index !== null) found.add(index);
  }
  return [...found].sort((a, b) => a - b);
}

const DONE_PHRASES = [
  "thats all",
  "that is all",
  "thats it",
  "that is it",
  "all done",
  "finished",
  "submit",
  "done",
].sort((a, b) => b.split(" ").length - a.split(" ").length);
const DONE_FILLER = new Set([
  "ok",
  "okay",
  "im",
  "all",
  "thats",
  "it",
  "so",
  "and",
  "well",
  "right",
]);

/** The transcript without a closing "done" and the filler around it, and whether it had one. */
export function splitDone(transcript: string): { done: boolean; rest: string; raw: string } {
  const said = words(transcript);
  for (const phrase of DONE_PHRASES) {
    const p = phrase.split(" ");
    const end = said.length - p.length;
    if (end >= 0 && p.every((w, i) => said[end + i] === w)) {
      const raw = said.slice(0, end).join(" ");
      const rest = said.slice(0, end);
      while (rest.length > 0 && DONE_FILLER.has(rest[rest.length - 1])) rest.pop();
      while (rest.length > 0 && DONE_FILLER.has(rest[0])) rest.shift();
      return { done: true, rest: rest.join(" "), raw };
    }
  }
  return { done: false, rest: transcript, raw: transcript };
}

/** True when the transcript ends the picking on a multi-select card. */
export function isDoneWord(transcript: string): boolean {
  return splitDone(transcript).done;
}

/** "Question. <text> One, <label>. Two, <label>." Descriptions are not read. */
export function questionSpeech(question: string, labels: readonly string[]): string {
  const split = aeSplitReading(question);
  const text = split.question.trim();
  const head = /[.?!]$/.test(text) ? text : `${text}.`;
  const options = labels.map((label, i) => {
    const l = label.trim().replace(/[.?!]+$/, "");
    return `${NUMBER_SPOKEN[i] ?? String(i + 1)}, ${l}.`;
  });
  // The reading itself is not spoken; the listener is told that it is there.
  const note = split.reading ? ["There is text to read first on screen."] : [];
  return [...note, "Question.", head, ...options].join(" ");
}

// The pending question card

export function isPendingElicitation(
  b: AnyBlock,
  conversationId: string | null,
): b is ElicitationBlock {
  return (
    b.type === "elicitation" &&
    b.status === "pending" &&
    (b.targetSessionId == null || b.targetSessionId === conversationId)
  );
}

/** A card with `isOther` set to false takes no words of the person's own. */
export function customAllowed(q: { isOther?: boolean }): boolean {
  return q.isOther !== false;
}

/** The key a card's answers use: the question's id, else its text. */
export function questionKey(q: { id?: string; question: string }): string {
  return q.id && q.id.length > 0 ? q.id : q.question;
}

/** The questions on a pending card, or null when it is not a question card Voice mode can answer. */
export function questionsOf(
  block: ElicitationBlock | undefined,
): AskUserQuestionPayload["questions"] | null {
  if (!block) return null;
  const payload =
    castAskUserQuestionPayload(block.askUserQuestion) ??
    parseAskUserQuestionPreview(block.contentPreview);
  const questions = payload?.questions;
  if (!questions || questions.length === 0 || questions.some((q) => q.isSecret)) return null;
  return questions;
}

/**
 * A pending yes-or-no card Voice mode can answer. Only the session-limit card qualifies: a
 * tool-permission card (Bash, Write, WebFetch) is never answered by a spoken word, because a
 * prompt-injected call could be approved without the person looking at it.
 */
export interface VoiceApproval {
  id: string;
  /** Always true: the session-limit card is the only card with a spoken answer. */
  slotCap: boolean;
}

/** The registered name of the session-limit policy (`config/server.yaml`). Exact match only. */
export const AE_SLOT_CAP_POLICY = "ae_slot_cap";

/** The pending session-limit card, or null for any other block. */
export function approvalOf(block: ElicitationBlock | undefined): VoiceApproval | null {
  if (!block || block.status !== "pending") return null;
  if (block.policyName !== AE_SLOT_CAP_POLICY) return null;
  const askPayload =
    castAskUserQuestionPayload(block.askUserQuestion) ??
    parseAskUserQuestionPreview(block.contentPreview);
  if (askPayload !== null) return null;
  const plan = block.exitPlanMode?.plan;
  if (typeof plan === "string" && plan !== "") return null;
  if (block.codexCommand) return null;
  if (typeof block.url === "string" && block.url !== "" && !block.url.startsWith("/approve/")) {
    return null;
  }
  const props = (block.requestedSchema as { properties?: unknown } | undefined)?.properties;
  if (props && typeof props === "object" && Object.keys(props).length > 0) return null;
  return { id: block.elicitationId, slotCap: true };
}

/** The line read aloud when an approval card appears. */
export function approvalSpeech(approval: VoiceApproval): string {
  return approval.slotCap
    ? "Slots full. Say run it, or decline."
    : "Approval needed. Say run it, or decline.";
}

/** How long after the approval line stops playing a heard final still counts as its echo. */
export const APPROVAL_TAIL_MS = 2500;

const ACCEPT_PHRASES = new Set(["run it", "yes", "yeah", "okay", "ok", "approve", "go ahead"]);
const DECLINE_PHRASES = new Set([
  "decline",
  "no",
  "cancel",
  "dont run it",
  "do not run it",
  "stop",
]);

/**
 * The verdict a spoken reply gives. Only a whole utterance that is exactly one of the listed
 * phrases counts ("run it", "yes", "decline", "no"); a longer sentence, a negation or two
 * phrases together ("run it or decline") match nothing.
 */
export function matchApprovalReply(text: string): "accept" | "decline" | null {
  const said = words(text).join(" ");
  if (DECLINE_PHRASES.has(said)) return "decline";
  if (ACCEPT_PHRASES.has(said)) return "accept";
  return null;
}
