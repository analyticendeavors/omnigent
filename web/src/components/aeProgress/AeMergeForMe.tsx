import { type ReactNode, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GitMergeIcon } from "lucide-react";
import { AE_BTN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import {
  AE_MERGE_FOR_ME_CHECKING,
  AE_MERGE_FOR_ME_COOL_MS,
  AE_MERGE_FOR_ME_HELP,
  AE_MERGE_FOR_ME_LABEL,
  AE_MERGE_FOR_ME_MOVED,
  AE_MERGE_FOR_ME_TAKE_BACK,
  AeMergeYesError,
  type AeMergePr,
  type AeOwnerYes,
  type AeSaidYes,
  AE_KEPT_ENDED_TEXT,
  type AeKeptEnded,
  aeArmedText,
  aeMayHaveYes,
  aeMergeFacts,
  aeMergeForMeAria,
  aeMergeForMeBlocked,
  aeMergeForMeState,
  aeMergeRef,
  aeMergingText,
  aeNoteUnsureYes,
  aeNoteYes,
  aeSaidFacts,
  sayAeMergeYes,
  takeBackAeMergeYes,
} from "@/lib/aeMergeForMe";
import { aeProgressQueryKey } from "@/hooks/useAeProgress";
import { aeClock, type AeProgressView, aeWithActedCards, aeWithMerging } from "@/lib/aeProgress";
import {
  type AeLookBinding,
  aeLookBinding,
  aeLookPrFacts,
  aeLookPrUrl,
  aeLookSameHead,
} from "@/lib/aeLookApprove";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";
import { cn } from "@/lib/utils";

const OTHER_BTN = cn(AE_BTN, AE_BTN_OTHER);
// The press the card offers: outlined in the Your move amber, as the mockup draws it.
const MERGE_BTN = cn(AE_BTN, AE_BTN_OTHER, "border-2 border-amber-500 dark:border-[#e8a23a]");
const TONE = {
  pass: "bg-emerald-500",
  wait: "bg-amber-500 dark:bg-[#e8a23a]",
  unknown: "bg-muted-foreground/50",
} as const;

/** The server's facts about the pull request: owner/repo#n, commit, checks and review. */
export function AeMergeFacts({ pr }: { pr: AeMergePr }) {
  const facts = aeMergeFacts(pr);
  return (
    <p
      className="mt-0.5 mb-0 flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[13px] text-muted-foreground"
      data-testid="ae-merge-facts"
    >
      <a
        href={pr.url}
        target="_blank"
        rel="noreferrer"
        title={pr.title ?? undefined}
        className="font-semibold text-foreground hover:underline dark:text-[#f1f1f3]"
      >
        {facts.ref}
      </a>
      <span>
        commit <code className="font-mono text-[12.5px]">{facts.commit}</code>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className={cn("size-2 rounded-full", TONE[facts.checksTone])} />
        {facts.checks}
      </span>
      <span>{facts.review}</span>
    </p>
  );
}

/**
 * One call on the owner's yes at a time: a double click sends one request, a lost answer is
 * noted so Take it back stays offered, and the waiting list and the chat's timeline are read
 * again after it, whatever the outcome.
 */
export function useAeMergeYesCall(pr: AeMergePr, sessionId: string | null) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  // Set before the first await, so a double click sends one request.
  const inFlight = useRef(false);
  const [failure, setFailure] = useState<{ text: string; unsure: boolean } | null>(null);
  // Note the yes shown, so a later push in this tab still says it no longer applies.
  const yesHead = (pr.yes ?? pr.kept)?.head ?? null;
  const unsaved = pr.keptEnded === "unconfirmed";
  useEffect(() => {
    if (yesHead) aeNoteYes(pr.url, yesHead);
    else if (unsaved) aeNoteYes(pr.url, null);
  }, [pr.url, yesHead, unsaved]);
  const run = (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    work()
      .catch((error: unknown) => {
        const unsure = error instanceof AeMergeYesError && error.unsure;
        if (unsure) aeNoteUnsureYes(pr.url);
        setFailure({ text: error instanceof Error ? error.message : String(error), unsure });
      })
      .finally(() => {
        inFlight.current = false;
        setBusy(false);
        void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
        if (sessionId) void client.invalidateQueries({ queryKey: aeProgressQueryKey(sessionId) });
      });
  };
  // DELETE, then forget the yes this tab saw, so the card offers Merge for me again. The
  // cached list drops its merging mark too: on a phone no poller may be mounted to refetch it.
  const takeBack = (after?: () => void) =>
    run(async () => {
      await takeBackAeMergeYes(pr);
      aeNoteYes(pr.url, null);
      client.setQueryData<AeWaitingList>(
        AE_WAITING_QUERY_KEY,
        (list) => list && { ...list, items: list.items.map((item) => aeWithoutYes(item, pr.url)) },
      );
      after?.();
    });
  return { busy, failure, run, takeBack };
}

/**
 * A stored yes (the server answered 200) moves the step, or the look card, out of Your move at
 * once: the cached waiting list marks the item merging with that yes and refolds its counts the
 * way the server does (merging items are never counted), and the cached progress view moves the
 * step to "merging". A look card is marked only when the yes covers its look at its commit. The
 * refetches that follow replace the guess. Never called for a refused or lost press; the caller
 * keeps a failure here from reading as a lost yes.
 */
export function aeMarkMerging(
  client: ReturnType<typeof useQueryClient>,
  pr: Pick<AeMergePr, "url" | "repo" | "number">,
  yes: AeSaidYes,
  sessionId: string | null,
) {
  const looks = new Set<string>();
  client.setQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY, (list) => {
    if (!list) return list;
    const items = list.items.map((item) => {
      const raw = item.pr as Record<string, unknown> | null | undefined;
      const look = aeLookItemOf(item, pr.url);
      if (look) {
        if (item.own_press || !yes.coversLook || !aeLookSameHead(look, yes.head)) return item;
        const { merge_stalled: _stalled, ...rest } = item;
        looks.add(item.id);
        return { ...rest, merging: true, pr: aeLookPrFacts(look, yes) };
      }
      if (!raw || raw.url !== pr.url) return item;
      return {
        ...item,
        merging: true,
        pr: { ...raw, ...aeSaidFacts(yes), kept_ended: null },
      };
    });
    const counted = items.filter(aeWaitsOnOwner);
    const by = (key: "session_id" | "family_root") => {
      const out: Record<string, number> = {};
      for (const item of counted) {
        const id = item.session_id;
        const name = key === "family_root" ? (item.family_root ?? id) : id;
        if (id && name) out[name] = (out[name] ?? 0) + 1;
      }
      return out;
    };
    return {
      ...list,
      items,
      total: counted.length,
      counts: Object.fromEntries(
        Object.keys(list.counts).map((kind) => [
          kind,
          counted.filter((item) => item.kind === kind).length,
        ]),
      ),
      counts_by_session: by("session_id"),
      counts_by_family: by("family_root"),
    };
  });
  if (!sessionId) return;
  const owner = `pr:${aeMergeRef(pr)}`;
  client.setQueryData<AeProgressView | "denied" | null>(aeProgressQueryKey(sessionId), (view) =>
    !view || view === "denied" ? view : aeWithActedCards(aeWithMerging(view, owner), looks),
  );
}

/** The binding of a look card on the pull request at *url*, else null. */
function aeLookItemOf(item: AeWaitingItem, url: string): AeLookBinding | null {
  const bound = item.kind === "look" ? aeLookBinding(item.merge_pr) : null;
  return bound && aeLookPrUrl(bound).toLowerCase() === url.toLowerCase() ? bound : null;
}

/** The item as the server lists it once its yes is gone: no merging mark, no yes. */
function aeWithoutYes(item: AeWaitingItem, url: string): AeWaitingItem {
  if (aeLookItemOf(item, url)) {
    const { merging: _merging, merge_stalled: _stalled, ...rest } = item;
    return { ...rest, pr: null };
  }
  const pr = item.pr as Record<string, unknown> | null | undefined;
  if (!pr || pr.url !== url) return item;
  const { merging: _merging, ...rest } = item;
  return { ...rest, pr: { ...pr, yes: null, kept: null } };
}

/** A failed or unsure call on the yes, under its button. */
export function AeMergeYesFailure({
  failure,
}: {
  failure: { text: string; unsure: boolean } | null;
}) {
  if (!failure) return null;
  return (
    <p
      role="alert"
      className={cn(
        "mt-1 mb-0 text-[12.5px]",
        failure.unsure
          ? "font-semibold text-amber-700 dark:text-[#e8a23a]"
          : "text-red-600 dark:text-red-400",
      )}
      data-testid="ae-merge-error"
      data-unsure={failure.unsure || undefined}
    >
      {failure.text}
    </p>
  );
}

/** Why a press held through GitHub's limit came back, until the next press. */
export function AeKeptEndedNote({ why }: { why: AeKeptEnded | null }) {
  if (!why) return null;
  return (
    <p
      className="mt-1.5 mb-0 text-[12.5px] font-semibold text-amber-700 dark:text-[#e8a23a]"
      data-testid="ae-merge-kept-ended"
    >
      {AE_KEPT_ENDED_TEXT[why]}
    </p>
  );
}

/**
 * The timeline's line for a merge wait whose yes is in at the head: it merges on its own once
 * its checks pass, so it is not on the owner. Take it back sends the card's own DELETE; the step
 * then lists in Your move again with Merge for me.
 */
export function AeMergingRow({
  pr,
  sessionId,
  nowMs,
}: {
  pr: AeMergePr;
  sessionId: string | null;
  nowMs: number;
}) {
  const { busy, failure, takeBack } = useAeMergeYesCall(pr, sessionId);
  const text = aeMergingText(pr, pr.yes ? aeClock(pr.yes.at, undefined, nowMs) : null);
  return (
    <div data-testid="ae-merging-row">
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-500" />
        <span className="min-w-0 flex-1">
          <b className="font-semibold text-foreground dark:text-[#f1f1f3]" title={aeMergeRef(pr)}>
            {text.title}
          </b>
          {` · ${text.detail}`}
        </span>
        <button
          type="button"
          className="shrink-0 cursor-pointer font-semibold text-link hover:underline disabled:cursor-default disabled:opacity-60 max-md:min-h-11"
          disabled={busy}
          aria-label={`${AE_MERGE_FOR_ME_TAKE_BACK}: your yes to merge ${aeMergeRef(pr)}`}
          onClick={() => takeBack()}
          data-testid="ae-merging-take-back"
        >
          {AE_MERGE_FOR_ME_TAKE_BACK}
        </button>
      </div>
      <AeMergeYesFailure failure={failure} />
    </div>
  );
}

/**
 * The press of Merge for me, and of the quiet line's Merge when green: it says yes to exactly the
 * head shown, and holds off for a few seconds once that head moves.
 */
export function useAeMergePress(pr: AeMergePr, sessionId: string | null) {
  const client = useQueryClient();
  const { busy, failure, run, takeBack: takeBackYes } = useAeMergeYesCall(pr, sessionId);
  const [cooling, setCooling] = useState(false);
  // The yes this tab's press stored, shown at once; the waiting list's own read replaces it once
  // a refresh lands after the press (a failed refresh leaves it showing).
  const [posted, setPosted] = useState<{ yes: AeOwnerYes; atMs: number } | null>(null);
  const listAt = client.getQueryState(AE_WAITING_QUERY_KEY)?.dataUpdatedAt ?? 0;
  const local = posted && !pr.yes && listAt <= posted.atMs ? posted.yes : null;
  const state = aeMergeForMeState(pr, local);
  const lastHead = useRef(pr.head);
  // A head that moved under the card turns the button off for a few seconds (and on a moved yes).
  useEffect(() => {
    const moved = lastHead.current !== pr.head && lastHead.current !== null;
    lastHead.current = pr.head;
    if (!moved && state !== "moved") return;
    setCooling(true);
    const timer = setTimeout(() => setCooling(false), AE_MERGE_FOR_ME_COOL_MS);
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs per head, not per poll
  }, [pr.head]);
  const shownHead = pr.head;
  const press = () => {
    if (!shownHead || !sessionId) return;
    run(async () => {
      const yes = await sayAeMergeYes(pr, shownHead, sessionId);
      aeNoteYes(pr.url, yes.head);
      // A held press is not a yes, so the card never says one is in.
      if (yes.keptUntil === undefined) setPosted({ yes, atMs: Date.now() });
      try {
        aeMarkMerging(client, pr, yes, sessionId);
      } catch {
        // Only the early guess is lost: the refetch after this call draws the merging row.
      }
    });
  };
  const takeBack = () => takeBackYes(() => setPosted(null));
  return { busy, failure, state, local, cooling, press, takeBack };
}

/**
 * A merge wait's actions: Merge for me beside Done and Paste results, or, once the yes is in,
 * the green box with Take it back. The press sends exactly the head the facts line shows.
 */
export function AeMergeForMe({
  pr,
  sessionId,
  nowMs,
  onDone,
  onPaste,
  jump,
}: {
  pr: AeMergePr;
  sessionId: string | null;
  nowMs: number;
  onDone: () => void;
  onPaste: () => void;
  jump: ReactNode;
}) {
  const { busy, failure, state, local, cooling, press, takeBack } = useAeMergePress(pr, sessionId);

  const blocked = aeMergeForMeBlocked(pr) ?? (sessionId ? null : "This step names no chat.");
  const shownYes = pr.yes ?? local;
  const armed = state === "armed" && shownYes !== null;
  const text = armed ? aeArmedText(pr, aeClock(shownYes.at, undefined, nowMs)) : null;
  // Take it back shows whenever a yes may exist, not only while it is armed.
  const canTakeBack = armed || aeMayHaveYes(pr, local);
  return (
    <div data-testid="ae-merge-for-me" data-state={state}>
      <AeMergeFacts pr={pr} />
      {text && (
        <div
          role="status"
          className="mt-2 flex gap-2.5 rounded-lg border border-emerald-600/50 bg-emerald-500/10 px-3 py-2 text-[13px] leading-[1.45] text-foreground dark:border-emerald-500/40 dark:bg-emerald-500/[0.08] dark:text-[#f1f1f3]"
          data-testid="ae-merge-armed"
        >
          <span aria-hidden className="mt-[5px] size-2 shrink-0 rounded-full bg-emerald-500" />
          <div className="min-w-0">
            <p className="m-0 font-semibold">{text.title}</p>
            <p className="m-0">{text.body}</p>
          </div>
        </div>
      )}
      {state === "checking" && (
        <p
          className="mt-1.5 mb-0 text-[12.5px] text-muted-foreground"
          data-testid="ae-merge-checking"
        >
          {AE_MERGE_FOR_ME_CHECKING}
        </p>
      )}
      {state === "moved" && (
        <p
          className="mt-1.5 mb-0 text-[12.5px] font-semibold text-amber-700 dark:text-[#e8a23a]"
          data-testid="ae-merge-moved"
        >
          {AE_MERGE_FOR_ME_MOVED}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!armed && (
          <>
            <button
              type="button"
              className={MERGE_BTN}
              disabled={busy || cooling || blocked !== null}
              title={blocked ?? undefined}
              aria-label={aeMergeForMeAria(pr)}
              onClick={press}
              data-testid="ae-merge-for-me-button"
            >
              <GitMergeIcon className="size-4 shrink-0" aria-hidden />
              {AE_MERGE_FOR_ME_LABEL}
            </button>
            <button type="button" className={OTHER_BTN} onClick={onDone} data-testid="ae-row-done">
              Done
            </button>
          </>
        )}
        {canTakeBack && (
          <button
            type="button"
            className={OTHER_BTN}
            disabled={busy}
            onClick={takeBack}
            data-testid="ae-merge-take-back"
          >
            {AE_MERGE_FOR_ME_TAKE_BACK}
          </button>
        )}
        <button
          type="button"
          className={OTHER_BTN}
          onClick={onPaste}
          data-testid="ae-row-paste-results"
        >
          Paste results
        </button>
        <span className="flex-1" />
        {jump}
      </div>
      {!armed && state !== "moved" && <AeKeptEndedNote why={pr.keptEnded} />}
      {!armed && state !== "checking" && (
        <p className="mt-1.5 mb-0 text-[12.5px] text-muted-foreground" data-testid="ae-merge-help">
          {blocked ?? AE_MERGE_FOR_ME_HELP}
        </p>
      )}
      <AeMergeYesFailure failure={failure} />
    </div>
  );
}
