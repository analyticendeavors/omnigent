import { type ReactNode, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GitMergeIcon } from "lucide-react";
import { AE_BTN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import {
  AE_MERGE_FOR_ME_COOL_MS,
  AE_MERGE_FOR_ME_HELP,
  AE_MERGE_FOR_ME_LABEL,
  AE_MERGE_FOR_ME_MOVED,
  AE_MERGE_FOR_ME_TAKE_BACK,
  type AeMergePr,
  aeArmedText,
  aeMergeFacts,
  aeMergeForMeAria,
  aeMergeForMeBlocked,
  aeMergeForMeState,
  aeNoteYes,
  sayAeMergeYes,
  takeBackAeMergeYes,
} from "@/lib/aeMergeForMe";
import { aeClock } from "@/lib/aeProgress";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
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
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cooling, setCooling] = useState(false);
  const state = aeMergeForMeState(pr);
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
  useEffect(() => {
    if (state === "armed") aeNoteYes(pr.url, pr.yes?.head ?? null);
  }, [state, pr.url, pr.yes?.head]);

  const refresh = () => void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
  const run = (work: () => Promise<void>, after: () => void) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    work()
      .then(after, (error: unknown) =>
        setFailure(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => {
        setBusy(false);
        refresh();
      });
  };
  const shownHead = pr.head;
  const press = () => {
    if (!shownHead || !sessionId) return;
    run(
      () => sayAeMergeYes(pr, shownHead, sessionId),
      () => aeNoteYes(pr.url, shownHead),
    );
  };
  const takeBack = () =>
    run(
      () => takeBackAeMergeYes(pr),
      () => aeNoteYes(pr.url, null),
    );

  const blocked = aeMergeForMeBlocked(pr) ?? (sessionId ? null : "This step names no chat.");
  const armed = state === "armed" && pr.yes;
  const text = armed ? aeArmedText(pr, aeClock(pr.yes!.at, undefined, nowMs)) : null;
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
      {state === "moved" && (
        <p
          className="mt-1.5 mb-0 text-[12.5px] font-semibold text-amber-700 dark:text-[#e8a23a]"
          data-testid="ae-merge-moved"
        >
          {AE_MERGE_FOR_ME_MOVED}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {armed ? (
          <button
            type="button"
            className={OTHER_BTN}
            disabled={busy}
            onClick={takeBack}
            data-testid="ae-merge-take-back"
          >
            {AE_MERGE_FOR_ME_TAKE_BACK}
          </button>
        ) : (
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
      {!armed && (
        <p className="mt-1.5 mb-0 text-[12.5px] text-muted-foreground" data-testid="ae-merge-help">
          {blocked ?? AE_MERGE_FOR_ME_HELP}
        </p>
      )}
      {failure && (
        <p
          role="alert"
          className="mt-1 mb-0 text-[12.5px] text-red-600 dark:text-red-400"
          data-testid="ae-merge-error"
        >
          {failure}
        </p>
      )}
    </div>
  );
}
