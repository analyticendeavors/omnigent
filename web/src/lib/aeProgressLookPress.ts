// A press on a look card (omnigent-ae, 2026-12-21): what is on its way, and what the server
// answered. Kept per card in the query cache, so the sentence of a refusal outlives a card that
// is drawn again, and a card drawn again never sends the same press twice.

import { type QueryClient, useQuery } from "@tanstack/react-query";
import { showToast } from "@/components/ui/toast";
import { AeHeadMovedError, aeLookPressAgainText } from "@/lib/aeLookHead";
import { AeMergeYesError } from "@/lib/aeMergeForMe";
import { AeActRefused, aeDropSettled } from "@/lib/aeServerQueue";
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

export type AeLookAct = "yes" | "approve" | "take";

export interface AeLookRefusal {
  text: string;
  /** The heads it speaks about: the one pressed, and the one the server said it moved to. */
  heads: string[];
  /** Refused because the pull request is a draft, so it ends with the draft. */
  draft: boolean;
  /** The answer was lost, so it ends once a read says whether the yes is stored. */
  unsure: boolean;
  at: number;
}

export interface AeLookPress {
  /** The press the server has not answered yet. */
  act: AeLookAct | null;
  /** The last answer, when it was a refusal; a new press keeps it until its own answer. */
  failure: AeLookRefusal | null;
  /** The yes this card's own press stored, from the server's answer. */
  yes: { at: number; look: boolean; sha: string } | null;
  /** The head an Approve given here was saved for. */
  doneSha: string | null;
  /** A press whose answer was lost: a yes may be stored, so Take it back stays. */
  unsure: boolean;
  /** When the last call ended: a gate read from before it says nothing about the yes now. */
  actedAt: number;
}

const IDLE: AeLookPress = {
  act: null,
  failure: null,
  yes: null,
  doneSha: null,
  unsure: false,
  actedAt: 0,
};

/** The line a card shows while a press is on its way. */
export const AE_LOOK_PENDING_TEXT: Record<AeLookAct, string> = {
  yes: "Sending your yes...",
  approve: "Saving your approval...",
  take: "Taking your yes back...",
};

/** Past this a press counts as unanswered, so a hung request never holds the card for good. */
export const AE_LOOK_PRESS_TIMEOUT_MS = 60_000;
export const AE_LOOK_NO_ANSWER =
  "The server has not answered for a minute, so this press may or may not have been saved. Reload the page to see, then press again if it was not.";

/** A refusal toast stays up this long: the card that would show the sentence is gone. */
export const AE_REFUSAL_TOAST_MS = 20_000;

const pressKey = (cardId: string) => ["ae-look-press", cardId] as const;

/** This card's press state, followed. */
export function useAeLookPress(cardId: string): AeLookPress {
  return (
    useQuery({
      queryKey: pressKey(cardId),
      queryFn: () => IDLE,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    }).data ?? IDLE
  );
}

/**
 * The refusal to show for head `sha`, or null once its cause ended: the head changed, a later
 * read says the pull request is no draft, or (`yesKnown`) a read settled a lost answer.
 */
export function aeLookRefusalText(
  failure: AeLookRefusal | null,
  sha: string,
  pull: { draft?: boolean; readAt: number },
  yesKnown: boolean,
): string | null {
  if (!failure || !failure.heads.includes(sha.toLowerCase())) return null;
  if (failure.draft && pull.draft === false && pull.readAt > failure.at) return null;
  if (failure.unsure && yesKnown) return null;
  return failure.text;
}

class NoAnswerError extends Error {}

function answerInTime(work: Promise<Partial<AeLookPress>>): Promise<Partial<AeLookPress>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new NoAnswerError(AE_LOOK_NO_ANSWER)),
      AE_LOOK_PRESS_TIMEOUT_MS,
    );
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Send one press for a card at head `sha`; a press while another is on its way does nothing.
 * `work` resolves to what the server's yes changed. A refusal is kept for the card, and also
 * shown as a toast when no card is drawn to show it. `onEnd` runs after either answer.
 */
export async function aeRunLookPress(
  client: QueryClient,
  press: { cardId: string; sha: string; act: AeLookAct },
  work: () => Promise<Partial<AeLookPress>>,
  onEnd: (refused: boolean) => void,
): Promise<void> {
  const key = pressKey(press.cardId);
  const patch = (over: Partial<AeLookPress>) =>
    client.setQueryData<AeLookPress>(key, (was) => ({ ...(was ?? IDLE), ...over }));
  if (client.getQueryData<AeLookPress>(key)?.act) return;
  patch({ act: press.act });
  let refused = false;
  try {
    const changed = await answerInTime(work());
    patch({ failure: null, ...changed, act: null, actedAt: Date.now() });
  } catch (error: unknown) {
    refused = true;
    const moved = error instanceof AeHeadMovedError ? error : null;
    const text = moved
      ? aeLookPressAgainText(moved.head)
      : error instanceof Error
        ? error.message
        : String(error);
    const now = Date.now();
    // A press on the yes with no answer may have been stored, so Take it back stays.
    const unsure =
      (error instanceof AeMergeYesError && error.unsure) ||
      (error instanceof NoAnswerError && press.act !== "approve");
    patch({
      act: null,
      actedAt: now,
      failure: {
        text,
        heads: [press.sha, moved?.head].flatMap((head) => (head ? [head.toLowerCase()] : [])),
        // The server's sentence is the only thing that names this cause.
        draft: /\bstill a draft\b/i.test(text),
        unsure,
        at: now,
      },
      ...(unsure ? { unsure } : {}),
    });
    const settled = error instanceof AeActRefused && error.settled;
    const drawn = (client.getQueryCache().find({ queryKey: key })?.getObserversCount() ?? 0) > 0;
    if (settled || !drawn) showToast(text, { duration: AE_REFUSAL_TOAST_MS });
    if (settled) {
      client.setQueryData<AeWaitingList>(
        AE_WAITING_QUERY_KEY,
        (list) => list && aeDropSettled(list, press.cardId),
      );
    }
  }
  onEnd(refused);
}
