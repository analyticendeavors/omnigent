import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitMergeIcon, GitPullRequestIcon } from "lucide-react";
import { AE_BTN, AE_BTN_MAIN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import {
  AE_LOOK_APPROVE_ONLY,
  AE_LOOK_MERGE_HELP,
  AE_LOOK_MERGE_LABEL,
  aeLookArmedText,
  aeLookRef,
  aeLookShortSha,
  approveAeLook,
  fetchAeLookGate,
  type AeLookBinding,
} from "@/lib/aeLookApprove";
import {
  AE_MERGE_FOR_ME_TAKE_BACK,
  AeMergeYesError,
  sayAeMergeYes,
  takeBackAeMergeYes,
} from "@/lib/aeMergeForMe";
import { aeClock } from "@/lib/aeProgress";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { cn } from "@/lib/utils";

const gateKey = (b: AeLookBinding) => ["ae-look-gate", b.repo, b.number] as const;

/**
 * A look card's Approve beside the pull request it approves, as the server read it from GitHub:
 * owner/repo#number, title and short head SHA. Approving records the look for that head only.
 * When the pull request merges on Ask me to merge, the card also offers "Looks good, merge for
 * me": one press records the look and a one-time yes for that head. A card already answered
 * (here or queued) keeps the pull request row but no live Approve.
 */
export function AeLookApprove({
  cardId,
  binding,
  sessionId = null,
  answered = false,
}: {
  cardId: string;
  binding: AeLookBinding;
  /** The card's chat, which the yes is given in; without one only Approve shows. */
  sessionId?: string | null;
  answered?: boolean;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<{ text: string; unsure: boolean } | null>(null);
  const [yesAt, setYesAt] = useState<number | null>(null);
  const [takenBack, setTakenBack] = useState(false);
  const inFlight = useRef(false);
  const gate = useQuery({
    queryKey: gateKey(binding),
    queryFn: () => fetchAeLookGate(binding),
    enabled: !answered && Boolean(sessionId),
    retry: false,
    staleTime: 30_000,
  });

  const run = (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    work()
      .catch((error: unknown) =>
        setFailure({
          text: error instanceof Error ? error.message : String(error),
          unsure: error instanceof AeMergeYesError && error.unsure,
        }),
      )
      .finally(() => {
        inFlight.current = false;
        setBusy(false);
        void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
      });
  };
  const approve = () => {
    if (done || answered) return;
    run(async () => {
      await approveAeLook(cardId);
      setDone(true);
    });
  };
  const merge = () => {
    if (!sessionId) return;
    run(async () => {
      const yes = await sayAeMergeYes(binding, binding.sha, sessionId, true);
      setTakenBack(false);
      setYesAt(yes.at);
    });
  };
  const takeBack = () =>
    run(async () => {
      await takeBackAeMergeYes(binding);
      setYesAt(null);
      setTakenBack(true);
      void client.invalidateQueries({ queryKey: gateKey(binding) });
    });

  const read = gate.data;
  const twoButtons = !answered && !done && Boolean(sessionId) && read?.askMode === true;
  // A yes stored for this head before the card rendered shows the after state on load.
  const storedYes = !takenBack && read?.ownerYes === true && read.head === binding.sha;
  const armed = twoButtons && (yesAt !== null || storedYes);
  const armedText = armed ? aeLookArmedText(binding, yesAt === null ? null : aeClock(yesAt)) : null;
  const url = `https://github.com/${binding.repo}/pull/${binding.number}`;
  const prLine = (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-0 flex-1 basis-56 items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground"
      title={binding.title ?? undefined}
      data-testid="ae-q-look-pr"
    >
      <GitPullRequestIcon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate font-semibold text-foreground">{aeLookRef(binding)}</span>
      {binding.title && <span className="min-w-0 truncate">{binding.title}</span>}
      <code className="shrink-0 rounded bg-muted px-1 font-mono text-[11.5px]">
        {aeLookShortSha(binding)}
      </code>
    </a>
  );
  const takeBackButton = (
    <button
      type="button"
      disabled={busy}
      className={cn(AE_BTN, AE_BTN_OTHER)}
      onClick={takeBack}
      data-testid="ae-q-look-take-back"
    >
      {AE_MERGE_FOR_ME_TAKE_BACK}
    </button>
  );
  const approveButton = (
    <button
      type="button"
      disabled={busy || done || answered}
      className={cn(AE_BTN, twoButtons ? AE_BTN_OTHER : AE_BTN_MAIN)}
      onClick={approve}
      aria-label={`Approve the look of ${aeLookRef(binding)} at ${aeLookShortSha(binding)}`}
      data-testid="ae-q-look-approve"
    >
      {done ? "Approved" : answered ? "Answered" : twoButtons ? AE_LOOK_APPROVE_ONLY : "Approve"}
    </button>
  );

  return (
    <div className="mt-1.5 mb-2" data-testid="ae-q-look" data-form={twoButtons ? "merge" : "plain"}>
      {armedText ? (
        <>
          <div
            role="status"
            className="flex gap-2.5 rounded-lg border border-emerald-600/50 bg-emerald-500/10 px-3 py-2 text-[13px] leading-[1.45] text-foreground dark:border-emerald-500/40 dark:bg-emerald-500/[0.08] dark:text-[#f1f1f3]"
            data-testid="ae-q-look-armed"
          >
            <span aria-hidden className="mt-[5px] size-2 shrink-0 rounded-full bg-emerald-500" />
            <div className="min-w-0">
              <p className="m-0 font-semibold">{armedText.title}</p>
              <p className="m-0">{armedText.body}</p>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {takeBackButton}
            {prLine}
          </div>
        </>
      ) : twoButtons ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              className={cn(AE_BTN, AE_BTN_MAIN, "inline-flex items-center gap-1.5")}
              onClick={merge}
              aria-label={`${AE_LOOK_MERGE_LABEL}: ${aeLookRef(binding)} at commit ${aeLookShortSha(binding)}`}
              data-testid="ae-q-look-merge"
            >
              <GitMergeIcon className="size-3.5 shrink-0" aria-hidden />
              {AE_LOOK_MERGE_LABEL}
            </button>
            {approveButton}
            {failure?.unsure && takeBackButton}
          </div>
          <div className="mt-1.5 flex">{prLine}</div>
          <p className="mt-1 mb-0 text-[12.5px] text-muted-foreground" data-testid="ae-q-look-help">
            {AE_LOOK_MERGE_HELP}
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {approveButton}
          {prLine}
        </div>
      )}
      {failure && (
        <p
          role="alert"
          className="mt-1 text-[12.5px] text-red-600 dark:text-red-400"
          data-testid="ae-q-look-error"
        >
          {failure.text}
        </p>
      )}
    </div>
  );
}
