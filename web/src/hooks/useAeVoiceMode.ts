// The Voice mode loop: the mic listens while idle, a finished sentence plus a short
// grace sends the draft, the mic is muted from send until the reply has been spoken,
// and a pending question card is read aloud and answered by voice.

import {
  enterVoiceAudioSession,
  leaveVoiceAudioSession,
  releaseVoiceAudioHold,
} from "@/lib/aeAudioSession";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import {
  APPROVAL_TAIL_MS,
  type AeMicController,
  approvalOf,
  approvalSpeech,
  customAllowed,
  GRACE_MS,
  SERVER_STT_GRACE_MS,
  isPendingElicitation,
  matchApprovalReply,
  matchSpokenOption,
  matchSpokenOptions,
  questionKey,
  questionsOf,
  questionSpeech,
  RESUME_MS,
  setVoiceBarged,
  setVoicePhase,
  splitDone,
  stopVoice,
  syncVoiceLabel,
  useVoiceSnapshot,
  type VoicePhase,
} from "@/lib/aeVoiceMode";
import { activeEchoWords, resetEcho, splitEcho } from "@/lib/aeVoiceEcho";
import { withApprovalSource } from "@/lib/aeApprovalSource";
import { logVoice, uploadVoiceLog, useVoiceLogOnHide } from "@/lib/aeVoiceLog";
import { useMicWhileSpeaking } from "@/lib/aeVoiceMic";
import { resumeVoiceAudioContext, unlockVoiceAudioContext } from "@/lib/aeVoiceServerStt";
import { useChatStore } from "@/store/chatStore";

/** If the chat never shows a turn after a send, stop waiting for it. */
const SEND_WAIT_MS = 5000;
/** Send now: the longest wait for the stopped take's last words before sending what is there. */
export const SEND_NOW_CAP_MS = 1500;
/** Send now: after the last final, how long the draft takes to settle before it is sent. */
const SEND_NOW_SETTLE_MS = 150;
/** One retry of a mic start that failed. */
const MIC_RETRY_MS = 1000;
/**
 * Backstop for a start that produced no report at all. Long on purpose: the first server
 * take cold-loads the speech model, which can take about 40 s, and that is not a failure.
 */
export const MIC_START_NET_MS = 60_000;
const LABEL_KEY = "ae.voice";
/** If the approval line never starts to play, the mic answer opens after this long. */
const APPROVAL_NO_PLAY_MS = 8000;

export interface UseAeVoiceModeArgs {
  chatId: string | null;
  controller: MutableRefObject<AeMicController | null>;
  status: string;
  /** The composer draft. */
  value: string;
  /** Sends the draft exactly as the Send button does. */
  submit: () => void;
  /** False while the composer would refuse a send (locked, disabled, a card pending). */
  canSend: boolean;
  /** The session's labels once loaded; the server's `ae.voice` is compared with the switch. */
  labels?: Record<string, string> | null;
}

export interface AeVoiceMode {
  on: boolean;
  phase: VoicePhase;
  /** A question card Voice mode is answering; the mic stays live for it. */
  cardActive: boolean;
  /** A yes-or-no card (such as the session limit) waits for a spoken answer; the mic stays live. */
  approvalActive: boolean;
  /** The panel's Run it / Decline buttons: resolves the pending yes-or-no card. */
  answerApproval: (action: "accept" | "decline") => void;
  /** Why the mic is unavailable, when Voice mode knows ("" otherwise). */
  micDetail: string | null;
  /** A final sentence arrived; true when Voice mode used it (the draft should not take it). */
  onFinal: (text: string) => boolean;
  /** A partial arrived; true when Voice mode used it (the draft should not take it). */
  onPartial: (text: string) => boolean;
  /**
   * Heard text with the speaker's own echo removed ("" when it is all echo, or held while a
   * reply plays until it is clearly the person). Their own words heard while audio plays
   * barge in when the mic stays open while speaking. `kind` is whether it is an interim or
   * a final result.
   */
  filterHeard: (text: string, kind: "interim" | "final") => string;
  /**
   * Sends the heard draft at once instead of waiting out the send pause: stops the take, lets its
   * last words land, then sends once. False when it cannot send (no draft, a card is pending, the
   * composer refuses), so the key can do what it did before.
   */
  sendNow: () => boolean;
  /** Stops the reply being spoken (the hotkey); true when it did. The mic stays on. */
  bargeIn: () => boolean;
  /** The mic reports it started or stopped listening (or failed to start). */
  onListening: (listening: boolean, reason?: "deaf") => void;
  /** A tap on the unavailable or paused panel: a fresh retry budget, then a new recognizer. */
  restartMic: () => void;
}

/** Shown on the unavailable panel after the mic went quiet twice in a row. */
export const MIC_DEAF_DETAIL = "Mic went quiet, tap to restart";

interface CardState {
  id: string;
  index: number;
  answers: Record<string, string | string[]>;
  picked: string[];
  custom: string;
}

export function useAeVoiceMode({
  chatId,
  controller,
  status,
  value,
  submit,
  canSend,
  labels,
}: UseAeVoiceModeArgs): AeVoiceMode {
  const voice = useVoiceSnapshot(chatId);
  const { on, speaking, barged, playing } = voice;
  const micMode = useMicWhileSpeaking();
  // The newest pending card is the one on screen (as the approve hotkey reads it).
  const block = useChatStore((s) => {
    for (let i = s.blocks.length - 1; i >= 0; i -= 1) {
      const b = s.blocks[i];
      if (isPendingElicitation(b, s.conversationId)) return b;
    }
    return undefined;
  });
  const sessionRunning = useChatStore((s) => s.sessionStatus === "running");
  const queued = useChatStore((s) => s.pendingUserMessages.some((p) => !p.aeHeld));
  const questions = on ? questionsOf(block?.type === "elicitation" ? block : undefined) : null;
  const cardActive = questions !== null;
  const approval = on && !cardActive ? approvalOf(block) : null;
  const approvalActive = approval !== null;

  const [awaiting, setAwaiting] = useState(false);
  // Send now: the take is stopping so its tail can land before the draft is sent.
  const [flushing, setFlushing] = useState(false);
  const flushRef = useRef(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Finals for the take Send now stopped never arm a grace; cleared when the mic listens again.
  const sentNowTake = useRef(false);
  const flushChat = useRef<string | null>(null);
  // Set inside send() and cleared after the next render: two presses in one render send once.
  const sendLock = useRef(false);
  const [ready, setReady] = useState(true);
  const [micListening, setMicListening] = useState(false);
  const [micFailed, setMicFailed] = useState(false);
  const [micStopped, setMicStopped] = useState(false);
  const [micDetail, setMicDetail] = useState<string | null>(null);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const netTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onListeningRef = useRef<(listening: boolean) => void>(() => {});
  const card = useRef<CardState | null>(null);
  // The mic's own report of a start in flight, our stop, and failures so far this cycle.
  const startPending = useRef(false);
  const stopAsked = useRef(false);
  const failures = useRef(0);
  // Takes in a row that the mic reported deaf; only heard words (or a new cycle) clear it.
  const deafStreak = useRef(0);
  // Echo guard: the spoken words in force when this utterance began, and interims in a row
  // that held two or more new words.
  const utteranceWords = useRef<readonly string[] | null>(null);
  const personInterims = useRef(0);
  // Approval answers: the cards already answered by voice, when the recognition of the
  // current utterance began, and the moment before which a heard final is the line's echo.
  const approvalAnswered = useRef<Set<string>>(new Set());
  /** Approvals whose POST is on its way, so a second answer cannot double-submit. */
  const approvalInFlight = useRef<Set<string>>(new Set());
  const utteranceStartedAt = useRef<number | null>(null);
  const approvalReadyAt = useRef(0);
  const approvalPlaybackSeen = useRef(false);

  // A turn is under way once the chat streams, the session runs, or the message is queued.
  const busy = status === "streaming" || sessionRunning || queued;
  const waiting = !cardActive && !approvalActive && !barged && (awaiting || busy);
  // The mic is muted while a reply is queued or made, and while it plays in "wait"; it opens
  // in "always" only once audio really plays. Thinking stays muted in both.
  const muted = on && (speaking ? micMode === "wait" || !playing : waiting);
  const quiet = muted || !ready;
  const wantListen = on && !quiet;

  const latest = useRef({
    value,
    submit,
    canSend,
    muted,
    quiet,
    wantListen,
    micListening,
    questions,
    approval,
    speak: voice.speak,
    speaking,
    playing,
    micMode,
  });
  latest.current = {
    value,
    submit,
    canSend,
    muted,
    quiet,
    wantListen,
    micListening,
    questions,
    approval,
    speak: voice.speak,
    speaking,
    playing,
    micMode,
  };
  const readyRef = useRef(ready);
  readyRef.current = ready;
  // The voice log goes to the server with the chat it belongs to (see uploadVoiceLog).
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const voiceOnRef = useRef(on);
  voiceOnRef.current = on;
  useVoiceLogOnHide(on, () => chatIdRef.current);

  const clearGrace = useCallback(() => {
    if (graceTimer.current !== null) clearTimeout(graceTimer.current);
    graceTimer.current = null;
  }, []);

  useEffect(() => {
    sendLock.current = false;
  });

  const send = useCallback(() => {
    const now = latest.current;
    if (sendLock.current) return;
    if (!now.canSend) {
      logVoice(
        "send refused",
        now.approval !== null
          ? "approval pending"
          : now.questions !== null
            ? "card pending"
            : "composer",
      );
      return;
    }
    sendLock.current = true;
    logVoice("send");
    setAwaiting(true);
    if (sendTimer.current !== null) clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => {
      sendTimer.current = null;
      setAwaiting(false);
    }, SEND_WAIT_MS);
    now.submit();
  }, []);

  const endFlush = useCallback(() => {
    if (flushTimer.current !== null) clearTimeout(flushTimer.current);
    flushTimer.current = null;
    flushRef.current = false;
    setFlushing(false);
  }, []);

  // Send now: the stopped take is done (or the cap passed); send the settled draft once.
  const finishFlush = useCallback(() => {
    if (!flushRef.current) return;
    endFlush();
    const now = latest.current;
    if (flushChat.current !== chatIdRef.current || !voiceOnRef.current) return;
    if (now.value.trim() === "" || now.quiet) return;
    send();
  }, [endFlush, send]);

  // This mounted chat's Voice mode holds the audio session (a count, so two Voice chats or a
  // remount never restore it early). A start tap's hold (new-chat Voice button, Voice switch)
  // is released only after this chat has entered, so the count never reaches zero between them.
  // Reading a snapshot enters nothing; only a chat whose Voice runs here does.
  useEffect(() => {
    if (!on || chatId === null) return;
    enterVoiceAudioSession();
    releaseVoiceAudioHold();
    return () => leaveVoiceAudioSession();
  }, [on, chatId]);

  // Another chat: nothing started for the old one may fire for the new one.
  useEffect(
    () => () => {
      clearGrace();
      endFlush();
      sentNowTake.current = false;
      if (sendTimer.current !== null) clearTimeout(sendTimer.current);
      if (retryTimer.current !== null) clearTimeout(retryTimer.current);
      if (netTimer.current !== null) clearTimeout(netTimer.current);
      sendTimer.current = null;
      retryTimer.current = null;
      netTimer.current = null;
      card.current = null;
      startPending.current = false;
      stopAsked.current = false;
      failures.current = 0;
      deafStreak.current = 0;
      resetEcho();
      utteranceWords.current = null;
      personInterims.current = 0;
      approvalAnswered.current = new Set();
      utteranceStartedAt.current = null;
      approvalReadyAt.current = 0;
      approvalPlaybackSeen.current = false;
      setAwaiting(false);
      setMicFailed(false);
      setMicStopped(false);
      setMicDetail(null);
    },
    [chatId, clearGrace, endFlush],
  );

  // Make the server's label agree with this browser's switch, once per chat.
  const labelValue = labels ? labels[LABEL_KEY] : undefined;
  const labelKnown = labels !== undefined && labels !== null;
  useEffect(() => {
    if (chatId && labelKnown) syncVoiceLabel(chatId, labelValue === "on");
    // Once per chat: later label refreshes follow the switch, they do not lead it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, labelKnown]);

  // A send hands over to the chat's own status the moment a turn shows; it lets go by
  // itself only when no turn ever showed (the send did not happen).
  useEffect(() => {
    if (awaiting && busy) {
      setAwaiting(false);
      if (sendTimer.current !== null) clearTimeout(sendTimer.current);
      sendTimer.current = null;
    }
  }, [awaiting, busy]);

  // The mic comes back RESUME_MS after the chat goes quiet.
  useEffect(() => {
    if (muted) {
      setReady(false);
      return;
    }
    if (readyRef.current) return;
    const t = setTimeout(() => setReady(true), RESUME_MS);
    return () => clearTimeout(t);
  }, [muted]);

  /** The send pause for the live mic path: server dictation already waited out the silence. */
  const graceMs = useCallback(
    () => (controller.current?.takePath?.() === "server" ? SERVER_STT_GRACE_MS : GRACE_MS),
    [controller],
  );

  const clearNet = useCallback(() => {
    if (netTimer.current !== null) clearTimeout(netTimer.current);
    netTimer.current = null;
  }, []);

  const startMic = useCallback(() => {
    const mic = controller.current;
    if (!mic || mic.isListening()) return;
    startPending.current = true;
    stopAsked.current = false;
    clearNet();
    // If the mic never answers, call it a failed start so the retry path runs.
    netTimer.current = setTimeout(() => {
      netTimer.current = null;
      if (!startPending.current) return;
      logVoice("mic stalled", "no answer to start");
      void uploadVoiceLog("mic_stalled", chatIdRef.current);
      controller.current?.stop();
      onListeningRef.current(false);
    }, MIC_START_NET_MS);
    // No tap here (auto-arm, chat switch): wake the context a tap made earlier, if any.
    resumeVoiceAudioContext();
    mic.start();
  }, [controller, clearNet]);

  const wasOn = useRef(on);
  // The chat Voice mode was on in, taken when it came on: its log belongs to that chat.
  const onChatId = useRef(chatId);
  // Switching chats is not Voice ending: the effect below still stops the mic and logs the
  // end when the new chat has Voice off, but it skips the voice_end upload and lets the new
  // chat start its own edge.
  const lastChatId = useRef(chatId);
  const chatSwitched = useRef(false);
  useEffect(() => {
    if (lastChatId.current === chatId) return;
    lastChatId.current = chatId;
    chatSwitched.current = true;
  }, [chatId]);
  useEffect(() => {
    const mic = controller.current;
    const switched = chatSwitched.current;
    chatSwitched.current = false;
    if (!on) {
      clearGrace();
      endFlush();
      // Turning the switch off hands the mic back, quiet.
      if (wasOn.current) {
        logVoice("voice end");
        if (!switched) void uploadVoiceLog("voice_end", onChatId.current);
      }
      if (wasOn.current && mic) {
        stopAsked.current = mic.isListening() || startPending.current;
        startPending.current = false;
        mic.stop();
      }
      wasOn.current = false;
      failures.current = 0;
      deafStreak.current = 0;
      setMicFailed(false);
      setMicStopped(false);
      setMicDetail(null);
      return;
    }
    if (!wasOn.current || switched) onChatId.current = chatId;
    wasOn.current = true;
    if (!mic) return;
    if (wantListen) {
      // A new listening cycle: an earlier failure or hand-stop is forgotten.
      setMicStopped(false);
      if (!mic.isListening() && !startPending.current) {
        failures.current = 0;
        deafStreak.current = 0;
        setMicFailed(false);
        setMicDetail(null);
        startMic();
      }
    } else {
      stopAsked.current = mic.isListening() || startPending.current;
      startPending.current = false;
      if (retryTimer.current !== null) clearTimeout(retryTimer.current);
      retryTimer.current = null;
      clearNet();
      // A start still connecting is withdrawn too, not only a live stream.
      mic.stop();
    }
  }, [on, wantListen, chatId, controller, clearGrace, clearNet, startMic, endFlush]);

  const onListening = useCallback(
    (listening: boolean, reason?: "deaf") => {
      // A mic start or stop ends the utterance: an interim with no final leaves no pin behind.
      utteranceWords.current = null;
      personInterims.current = 0;
      utteranceStartedAt.current = null;
      if (listening) {
        sentNowTake.current = false;
        clearNet();
        startPending.current = false;
        failures.current = 0;
        setMicFailed(false);
        setMicStopped(false);
        setMicDetail(null);
        setMicListening(true);
        return;
      }
      setMicListening(false);
      clearNet();
      if (reason === "deaf") {
        // A take that listened but heard nothing is a failed take: one retry, then say so.
        startPending.current = false;
        stopAsked.current = false;
        deafStreak.current += 1;
        if (deafStreak.current === 1) {
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            logVoice("mic retry");
            if (latest.current.wantListen && !latest.current.micListening) startMic();
          }, MIC_RETRY_MS);
        } else {
          logVoice("mic failed");
          void uploadVoiceLog("mic_deaf", chatIdRef.current);
          setMicDetail(MIC_DEAF_DETAIL);
          setMicFailed(true);
        }
        return;
      }
      if (startPending.current) {
        // The start never reached listening: try once more, then say so.
        startPending.current = false;
        failures.current += 1;
        if (failures.current === 1) {
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            logVoice("mic retry");
            if (latest.current.wantListen && !latest.current.micListening) startMic();
          }, MIC_RETRY_MS);
        } else {
          logVoice("mic failed");
          void uploadVoiceLog("mic_failed", chatIdRef.current);
          setMicFailed(true);
        }
      } else if (stopAsked.current) {
        // Our own stop finished. If the mic is wanted again by now (stop and start inside
        // a second), the start that was turned away is made again.
        stopAsked.current = false;
        if (latest.current.wantListen) startMic();
        return;
      } else if (latest.current.wantListen && !flushRef.current) {
        // Stopped from outside (the mic button, the hotkey): leave it stopped.
        logVoice("mic paused", "stopped from outside");
        // Not uploaded: this stop is also the user's own (the mic button, the hotkey) and the
        // two cannot be told apart here, so it stays a local log line only.
        setMicStopped(true);
      }
      stopAsked.current = false;
    },
    [startMic, clearNet],
  );
  onListeningRef.current = onListening;

  useEffect(() => {
    if (!chatId) return;
    const phase: VoicePhase = !on
      ? "off"
      : speaking
        ? "speaking"
        : micFailed
          ? "unavailable"
          : approvalActive
            ? "approval"
            : waiting
              ? "thinking"
              : micListening || flushing
                ? "listening"
                : micStopped
                  ? "paused"
                  : "starting";
    logVoice(`phase ${phase}`);
    setVoicePhase(chatId, phase);
  }, [
    chatId,
    on,
    speaking,
    micFailed,
    approvalActive,
    waiting,
    micListening,
    micStopped,
    flushing,
  ]);

  // A new question card: read it aloud, one question at a time.
  const cardId = block?.type === "elicitation" ? block.elicitationId : null;
  useEffect(() => {
    if (!on || !cardId) {
      card.current = null;
      return;
    }
    const qs = latest.current.questions;
    if (!qs || card.current?.id === cardId) return;
    card.current = { id: cardId, index: 0, answers: {}, picked: [], custom: "" };
    logVoice("card read");
    const q = qs[0];
    latest.current.speak?.(
      questionSpeech(
        q.question,
        q.options.map((o) => o.label),
      ),
    );
  }, [on, cardId, voice.speak]);

  // A new approval card (the session limit): say so once, and keep the mic open for the answer.
  const approvalId = approval?.id ?? null;
  const approvalSpoken = useRef<string | null>(null);
  useEffect(() => {
    if (!approvalId) {
      approvalSpoken.current = null;
      return;
    }
    const a = latest.current.approval;
    const say = latest.current.speak;
    if (!a || !say || approvalSpoken.current === approvalId) return;
    approvalSpoken.current = approvalId;
    logVoice("approval pending");
    // Nothing heard before the line has played and its tail has passed counts as an answer.
    approvalReadyAt.current = Math.max(approvalReadyAt.current, Date.now() + APPROVAL_NO_PLAY_MS);
    say(approvalSpeech(a));
  }, [approvalId, voice.speak]);

  // The approval line, or any voice, playing: its own sound reaching the mic is never an answer.
  // Playback ending starts a tail in which a heard final is still taken for its echo.
  const audible = speaking || playing;
  useEffect(() => {
    controller.current?.setAssistantAudible?.(audible);
  }, [audible, controller]);
  useEffect(() => {
    if (audible) {
      approvalPlaybackSeen.current = true;
      approvalReadyAt.current = Number.POSITIVE_INFINITY;
    } else if (approvalPlaybackSeen.current) {
      approvalPlaybackSeen.current = false;
      approvalReadyAt.current = Date.now() + APPROVAL_TAIL_MS;
    }
  }, [audible]);

  const restartMic = useCallback(() => {
    // A tap is a fresh start: the retry budget is whole again.
    unlockVoiceAudioContext();
    deafStreak.current = 0;
    failures.current = 0;
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    setMicFailed(false);
    setMicStopped(false);
    setMicDetail(null);
    controller.current?.restart();
  }, [controller]);

  const answerCard = useCallback((state: CardState, answer: string | string[]) => {
    const qs = latest.current.questions;
    if (!qs) return;
    state.answers[questionKey(qs[state.index])] = answer;
    state.index += 1;
    state.picked = [];
    state.custom = "";
    if (state.index < qs.length) {
      const next = qs[state.index];
      latest.current.speak?.(
        questionSpeech(
          next.question,
          next.options.map((o) => o.label),
        ),
      );
      return;
    }
    void useChatStore
      .getState()
      .submitApproval(state.id, "accept", state.answers, withApprovalSource("voice"));
  }, []);

  const onCardFinal = useCallback(
    (state: CardState, text: string) => {
      const qs = latest.current.questions;
      const q = qs?.[state.index];
      if (!q) return;
      const names = q.options.map((o) => o.label);
      const mayCustom = customAllowed(q);
      if (q.multiSelect) {
        // An option literally called "Done" is a pick, not the end of picking.
        const whole = matchSpokenOption(text, names);
        if (whole !== null && splitDone(names[whole]).done) {
          if (!state.picked.includes(names[whole])) state.picked.push(names[whole]);
          return;
        }
        const { done, rest, raw } = splitDone(text);
        // The whole remainder first ("merge it done" for a "Merge it" option); filler is
        // trimmed only when nothing matched.
        // Both are tried and the one with more picks wins, the whole remainder on a tie:
        // "one and three, I'm done" keeps both picks, "merge it done" keeps "Merge it".
        const fromRaw = matchSpokenOptions(raw, names).map((i) => names[i]);
        const fromRest = matchSpokenOptions(rest, names).map((i) => names[i]);
        const hits = fromRest.length > fromRaw.length ? fromRest : fromRaw;
        if (hits.length === 0 && rest.trim() !== "" && mayCustom) {
          state.custom = `${state.custom} ${rest}`.trim();
        }
        for (const h of hits) if (!state.picked.includes(h)) state.picked.push(h);
        if (done && (state.picked.length > 0 || state.custom !== "")) {
          answerCard(state, state.custom ? [...state.picked, state.custom] : [...state.picked]);
        }
        return;
      }
      const index = matchSpokenOption(text, names);
      if (index !== null) {
        state.custom = "";
        clearGrace();
        answerCard(state, names[index]);
        return;
      }
      // A card that takes no words of the person's own keeps listening for an option.
      if (!mayCustom) return;
      // No option matched: after the grace the words go in as the card's own answer.
      state.custom = `${state.custom} ${text}`.trim();
      clearGrace();
      graceTimer.current = setTimeout(() => {
        graceTimer.current = null;
        if (card.current === state && state.custom !== "") answerCard(state, state.custom);
      }, graceMs());
    },
    [answerCard, clearGrace, graceMs],
  );

  const bargeIn = useCallback((): boolean => {
    if (!chatId || !on || !latest.current.speaking) return false;
    logVoice("barge");
    clearGrace();
    setVoiceBarged(chatId, true);
    stopVoice(chatId);
    return true;
  }, [chatId, on, clearGrace]);

  const filterHeard = useCallback(
    (text: string, kind: "interim" | "final"): string => {
      if (!on) return text;
      // An utterance that began inside the window stays filtered however late its final lands.
      const live = activeEchoWords();
      // An interim after the window closed is a new utterance: an old pin is stale.
      if (kind === "interim" && live === null) utteranceWords.current = null;
      const words = live ?? utteranceWords.current;
      if (kind === "interim") {
        if (live !== null) utteranceWords.current = live;
      } else {
        utteranceWords.current = null;
      }
      if (!words) {
        personInterims.current = 0;
        return text;
      }
      const { fresh, person } = splitEcho(text, words);
      const now = latest.current;
      // Audio is playing and the mic is open: only clearly the person's words get through.
      if (now.speaking && now.playing && now.micMode === "always") {
        let confirmed = person;
        if (kind === "interim") {
          personInterims.current = person ? personInterims.current + 1 : 0;
          confirmed = personInterims.current >= 2;
        } else {
          personInterims.current = 0;
        }
        if (!confirmed) {
          logVoice("echo dropped");
          return "";
        }
        personInterims.current = 0;
        bargeIn();
      }
      return fresh.join(" ");
    },
    [on, bargeIn],
  );

  /**
   * Submits one approval and marks the id answered only once the POST went through. The store
   * rolls a failed POST back to a pending card without throwing, so a card that is pending again
   * after the call is a failure: the id is forgotten and the panel and a spoken answer can retry.
   */
  const sendApproval = useCallback(
    (id: string, action: "accept" | "decline", source: "voice" | "voice_panel") => {
      if (approvalInFlight.current.has(id)) return;
      approvalInFlight.current.add(id);
      void (async () => {
        let failed: boolean;
        try {
          await useChatStore
            .getState()
            .submitApproval(id, action, undefined, withApprovalSource(source));
          const pending = useChatStore
            .getState()
            .blocks.find((b) => b.type === "elicitation" && b.elicitationId === id);
          failed = pending?.type === "elicitation" && pending.status === "pending";
        } catch {
          failed = true;
        }
        approvalInFlight.current.delete(id);
        if (failed) {
          approvalAnswered.current.delete(id);
          logVoice("approval answer failed");
        } else {
          approvalAnswered.current.add(id);
        }
      })();
    },
    [],
  );

  const onFinal = useCallback(
    (text: string): boolean => {
      if (!on) return false;
      logVoice("final", text.slice(0, 60));
      // Something was heard: the mic is not deaf, whatever else this final does.
      deafStreak.current = 0;
      const startedAt = utteranceStartedAt.current ?? Date.now();
      utteranceStartedAt.current = null;
      const now = latest.current;
      const state = card.current;
      if (state && now.questions) {
        if (!now.quiet) onCardFinal(state, text);
        return true;
      }
      if (now.approval) {
        // The card is answered by a whole spoken "run it" or "decline", never while the line
        // (or any voice) plays, never inside its echo tail, and once per card.
        const id = now.approval.id;
        const clear = !now.speaking && !now.playing && startedAt >= approvalReadyAt.current;
        if (!now.quiet && clear && !approvalAnswered.current.has(id)) {
          const verdict = matchApprovalReply(text);
          if (verdict !== null) {
            logVoice("approval answer", verdict);
            clearGrace();
            sendApproval(id, verdict, "voice");
          }
        }
        return true;
      }
      // Sound heard while the chat is busy or the voice is talking never reaches the draft.
      if (now.quiet) {
        clearGrace();
        return true;
      }
      clearGrace();
      if (flushRef.current) {
        // Send now: the take's last words go in the draft, then it is sent once, settled.
        if (flushTimer.current !== null) clearTimeout(flushTimer.current);
        flushTimer.current = setTimeout(finishFlush, SEND_NOW_SETTLE_MS);
        return false;
      }
      // A final of the take Send now already sent never starts a second send.
      if (sentNowTake.current) return false;
      graceTimer.current = setTimeout(() => {
        graceTimer.current = null;
        const current = latest.current;
        if (current.quiet || current.value.trim() === "") return;
        send();
      }, graceMs());
      return false;
    },
    [on, onCardFinal, clearGrace, send, sendApproval, graceMs, finishFlush],
  );

  const onPartial = useCallback(
    (_text: string): boolean => {
      clearGrace();
      if (!on) return false;
      deafStreak.current = 0;
      if (utteranceStartedAt.current === null) utteranceStartedAt.current = Date.now();
      return (
        latest.current.quiet ||
        (card.current !== null && latest.current.questions !== null) ||
        latest.current.approval !== null
      );
    },
    [on, clearGrace],
  );

  const sendNow = useCallback((): boolean => {
    // A second press while the first is sending is spent, not passed on.
    if (flushRef.current || sendLock.current) return true;
    const current = latest.current;
    if (!current.canSend || current.quiet || current.value.trim() === "") return false;
    clearGrace();
    logVoice("send now");
    flushRef.current = true;
    flushChat.current = chatIdRef.current;
    sentNowTake.current = true;
    setFlushing(true);
    const mic = controller.current;
    if (mic && (mic.isListening() || startPending.current)) {
      // Our own stop: the take flushes its tail as a final before it ends.
      stopAsked.current = false;
      startPending.current = false;
      mic.stop();
      flushTimer.current = setTimeout(finishFlush, SEND_NOW_CAP_MS);
    } else {
      finishFlush();
    }
    return true;
  }, [clearGrace, controller, finishFlush]);

  const answerApproval = useCallback(
    (action: "accept" | "decline") => {
      const pending = latest.current.approval;
      if (!pending || approvalAnswered.current.has(pending.id)) return;
      logVoice("approval answer", `${action} panel`);
      clearGrace();
      sendApproval(pending.id, action, "voice_panel");
    },
    [clearGrace, sendApproval],
  );

  return {
    on,
    phase: voice.phase,
    cardActive,
    approvalActive,
    answerApproval,
    micDetail,
    filterHeard,
    bargeIn,
    sendNow,
    onFinal,
    onPartial,
    onListening,
    restartMic,
  };
}
