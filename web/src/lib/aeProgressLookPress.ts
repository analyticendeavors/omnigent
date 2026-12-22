// A press on a look card (omnigent-ae, 2026-12-21): what is on its way, and what the server
// answered. Kept per card in the query cache, so the sentence of a refusal outlives a card that
// is drawn again, and a card drawn again never sends the same press twice.

import { useEffect } from "react";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { showToast } from "@/components/ui/toast";
import type { AeLookBinding } from "@/lib/aeLookApprove";
import { AeHeadMovedError, aeLookPressAgainText } from "@/lib/aeLookHead";
import { AeMergeYesError } from "@/lib/aeMergeForMe";
import type { AePrCard } from "@/lib/aePrs";
import { AeActRefused, aeDropSettled } from "@/lib/aeServerQueue";
import type { AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";

export type AeLookAct = "yes" | "approve" | "take";

export interface AeLookRefusal {
  text: string;
  /** The question the server said the head moved to: the sentence follows the card there. */
  movedTo: string | null;
  /** What the pull request was, when that is the reason: the refusal ends with it. */
  cause: "draft" | "not open" | null;
  /** The press on the yes whose answer was lost: a read that settles the yes ends it. */
  lost: "yes" | "take" | null;
  at: number;
}

export interface AeLookPress {
  /** The question the outcomes below are about (`aeLookScope`); they never outlive it. */
  scope: string | null;
  /** The press the server has not answered yet; it guards the card whatever the scope. */
  act: AeLookAct | null;
  /** The last answer, when it was a refusal; a new press keeps it until its own answer. */
  failure: AeLookRefusal | null;
  /** The yes this card's own press stored, from the server's answer. */
  yes: { at: number; look: boolean } | null;
  /** An Approve given here was saved. */
  done: boolean;
  /** A press whose answer was lost: a yes may be stored, so Take it back stays. */
  unsure: boolean;
  /** When the last call ended: a gate read from before it says nothing about the yes now. */
  actedAt: number;
}

/** What a press changes once the server took it, and what to do then. */
export interface AeLookTaken {
  changed: Partial<Pick<AeLookPress, "yes" | "done" | "unsure">>;
  /** Runs only when the answer came in time and the card still asks the same question. */
  onTaken?: () => void;
}

const IDLE: AeLookPress = {
  scope: null,
  act: null,
  failure: null,
  yes: null,
  done: false,
  unsure: false,
  actedAt: 0,
};

/** The question a press answers: one pull request at one head. */
export const aeLookScope = (b: Pick<AeLookBinding, "repo" | "number" | "sha">) =>
  `${b.repo}#${b.number}@${b.sha}`.toLowerCase();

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
/** The card moved to new commits before the answer to a press on the old ones came. */
export const AE_LOOK_OVERTAKEN =
  "New commits arrived while your press was on its way, so it does not count for them. Look again, then press again.";

/** A refusal toast stays up this long: the card that would show the sentence is gone. */
export const AE_REFUSAL_TOAST_MS = 20_000;

const pressKey = (cardId: string) => ["ae-look-press", cardId] as const;

/** `was` for the question `scope`: outcomes about another one go, the press in flight stays. */
function forScope(was: AeLookPress, scope: string): AeLookPress {
  if (was.scope === scope) return was;
  const failure = was.failure?.movedTo === scope ? { ...was.failure, movedTo: null } : null;
  return { ...IDLE, scope, act: was.act, failure };
}

/** This card's press state for the question it shows now, followed. */
export function useAeLookPress(cardId: string, scope: string): AeLookPress {
  const client = useQueryClient();
  const stored = useQuery({
    queryKey: pressKey(cardId),
    queryFn: () => IDLE,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
  // Dropped from the store, not only hidden: a push back to an old head revives nothing.
  useEffect(() => {
    client.setQueryData<AeLookPress>(pressKey(cardId), (was) => was && forScope(was, scope));
  }, [client, cardId, scope]);
  return forScope(stored ?? IDLE, scope);
}

/**
 * True once a read newer than the refusal shows its cause ended: the draft is ready, the pull
 * request is open again, or (`yesKnown`) the gate settled an answer that was lost.
 */
export function aeLookRefusalOver(
  failure: AeLookRefusal,
  pull: { card?: Partial<Pick<AePrCard, "state" | "draft">>; readAt: number },
  yesKnown: boolean,
): boolean {
  if (failure.lost) return yesKnown;
  if (pull.readAt <= failure.at) return false;
  if (failure.cause === "draft") return pull.card?.draft === false;
  return failure.cause === "not open" && pull.card?.state === "open";
}

/** Delete a refusal whose cause ended, unless a later press left another. */
export function aeDropLookRefusal(client: QueryClient, cardId: string, at: number): void {
  client.setQueryData<AeLookPress>(pressKey(cardId), (was) =>
    was?.failure?.at === at ? { ...was, failure: null } : was,
  );
}

class NoAnswerError extends Error {}

function answerInTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new NoAnswerError(AE_LOOK_NO_ANSWER)),
      AE_LOOK_PRESS_TIMEOUT_MS,
    );
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function refusalOf(error: unknown, act: AeLookAct, binding: AeLookBinding): AeLookRefusal {
  const moved = error instanceof AeHeadMovedError ? error : null;
  const text = moved
    ? aeLookPressAgainText(moved.head)
    : error instanceof Error
      ? error.message
      : String(error);
  const lost = (error instanceof AeMergeYesError && error.unsure) || error instanceof NoAnswerError;
  return {
    text,
    movedTo: moved?.head ? aeLookScope({ ...binding, sha: moved.head }) : null,
    // The server's sentence is the only thing that names these causes.
    cause: /\bstill a draft\b/i.test(text)
      ? "draft"
      : /\bis not open\b/i.test(text)
        ? "not open"
        : null,
    lost: lost && act !== "approve" ? act : null,
    at: Date.now(),
  };
}

/**
 * Send one press for a card; a press while another is on its way does nothing. `work` only
 * talks to the server: an answer that comes after the press was given up changes nothing here.
 * A refusal is kept for the card, and also shown as a toast when no card is drawn to show it.
 * `onEnd` runs after either answer.
 */
export async function aeRunLookPress(
  client: QueryClient,
  press: { cardId: string; binding: AeLookBinding; act: AeLookAct },
  work: () => Promise<AeLookTaken>,
  onEnd: (refused: boolean) => void,
): Promise<void> {
  const key = pressKey(press.cardId);
  const scope = aeLookScope(press.binding);
  const read = () => client.getQueryData<AeLookPress>(key) ?? IDLE;
  const store = (next: AeLookPress) => client.setQueryData<AeLookPress>(key, next);
  if (read().act) return;
  store({ ...forScope(read(), scope), act: press.act });
  let refused = false;
  try {
    const { changed, onTaken } = await answerInTime(work());
    const was = read();
    if (was.scope === scope) {
      store({ ...was, failure: null, ...changed, act: null, actedAt: Date.now() });
      onTaken?.();
    } else {
      store({ ...was, act: null });
      if (press.act === "yes") showToast(AE_LOOK_OVERTAKEN, { duration: AE_REFUSAL_TOAST_MS });
    }
  } catch (error: unknown) {
    refused = true;
    const failure = refusalOf(error, press.act, press.binding);
    const was = read();
    const kept = was.scope === scope || was.scope === failure.movedTo;
    // Stored under the pressed question, then moved on to the one the card shows by now.
    const said = { ...was, scope, failure, actedAt: failure.at, act: null };
    store(
      kept
        ? forScope({ ...said, unsure: was.unsure || failure.lost !== null }, was.scope ?? scope)
        : { ...was, act: null },
    );
    const settled = error instanceof AeActRefused && error.settled;
    const drawn = (client.getQueryCache().find({ queryKey: key })?.getObserversCount() ?? 0) > 0;
    if (settled || !drawn || !kept)
      showToast(kept || settled ? failure.text : AE_LOOK_OVERTAKEN, {
        duration: AE_REFUSAL_TOAST_MS,
      });
    if (settled) {
      client.setQueryData<AeWaitingList>(
        AE_WAITING_QUERY_KEY,
        (list) => list && aeDropSettled(list, press.cardId),
      );
    }
  }
  onEnd(refused);
}
