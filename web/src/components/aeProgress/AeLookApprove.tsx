import { useEffect, useRef } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitMergeIcon, GitPullRequestIcon } from "lucide-react";
import { AE_BTN, AE_BTN_MAIN, AE_BTN_OTHER } from "@/lib/aeButtonLook";
import {
  AE_LOOK_APPROVE_ONLY,
  AE_LOOK_APPROVED_TITLE,
  AE_LOOK_MERGE_HELP,
  AE_LOOK_MERGE_LABEL,
  AE_LOOK_STALLED_TEXT,
  aeLookArmedText,
  aeLookBlocked,
  aeLookFullSha,
  aeLookOwnPressText,
  aeLookPrUrl,
  aeLookRef,
  aeLookSameHead,
  aeLookShortSha,
  approveAeLook,
  fetchAeLookGate,
  type AeLookBinding,
} from "@/lib/aeLookApprove";
import {
  AE_MERGE_FOR_ME_TAKE_BACK,
  type AeKeptEnded,
  sayAeMergeYes,
  takeBackAeMergeYes,
} from "@/lib/aeMergeForMe";
import { AeKeptEndedNote, aeMarkMerging } from "@/components/aeProgress/AeMergeForMe";
import { AeLookOwnMerge } from "@/components/aeProgress/AeLookOwnMerge";
import { aeProgressQueryKey } from "@/hooks/useAeProgress";
import { aeClock } from "@/lib/aeProgress";
import {
  AE_LOOK_PENDING_TEXT,
  type AeLookAct,
  type AeLookTaken,
  aeDropLookRefusal,
  aeLookRefusalOver,
  aeLookScope,
  aeRunLookPress,
  useAeLookPress,
} from "@/lib/aeProgressLookPress";
import { useAeLookInView } from "@/lib/aeProgressLookInView";
import { type AeBranchUpdate, aeBranchUpdatePending } from "@/lib/aeActionDock";
import { AE_PR_POLL_MS, type AePrCard, fetchAePrCard } from "@/lib/aePrs";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { cn } from "@/lib/utils";
import { aeLookMovedText } from "@/lib/aeLookHead";

/** Past the gate read's 30 s server cache, with a margin. */
const GATE_SETTLE_MS = 35_000;

const gateKey = (b: AeLookBinding) => ["ae-look-gate", b.repo, b.number] as const;

/**
 * A look card's Approve beside the pull request it approves, as the server read it from GitHub:
 * owner/repo#number, title and short head SHA. Approving records the look for that head only.
 * When the pull request merges on Ask me to merge, the card also offers "Looks good, merge for
 * me": one press records the look and a one-time yes for that head. A card already answered
 * (here or queued) keeps the pull request row but no live Approve.
 *
 * A yes with the look takes the card off the owner at once (`aeMarkMerging`): the timeline's
 * merging row carries it on, with Take it back. When the pull request changes a file the gate
 * always sends to the owner (`ownPress`), or a yes is in and the merge stopped (`stalled`), the
 * card offers the owner's own Merge instead (2026-12-16).
 *
 * A press never looks dead (2026-12-21): a line says it is on its way, a refusal stays until the
 * next answer or until its cause ends (`useAeLookPress`), and a pull request that cannot take a
 * yes says why beside the disabled button.
 */
export function AeLookApprove({
  cardId,
  binding: bound,
  sessionId = null,
  pictures = false,
  answered = false,
  ownPress = null,
  stalled = false,
  keptEnded = null,
  filedSha = null,
  liveHead = null,
  onAnswered,
}: {
  cardId: string;
  binding: AeLookBinding;
  /** The card's chat, which the yes is given in; without one only Approve shows. */
  sessionId?: string | null;
  /** The card draws pictures, so a press can honestly cover a look; without them only Approve. */
  pictures?: boolean;
  answered?: boolean;
  /** The changed file that only the owner's own Merge gets past the gate. */
  ownPress?: string | null;
  /** The yes is in, but nothing runs any more: the gate stopped. */
  stalled?: boolean;
  /** Why a press held through GitHub's limit came back without a yes. */
  keptEnded?: AeKeptEnded | null;
  /** The head the card's pictures were filed at, when the card moved since. */
  filedSha?: string | null;
  /** The head GitHub has now, as the server last read it. */
  liveHead?: string | null;
  /** The server took an Approve or a yes given here. */
  onAnswered?: () => void;
}) {
  // The card follows the live head: a press acts on it, and the card says what moved.
  const binding = liveHead ? { ...bound, sha: liveHead } : bound;
  const pictured = filedSha ?? bound.sha;
  const moved = pictured.toLowerCase() !== binding.sha.toLowerCase();
  // Each button names the commit it acts on once that is not the pictured one.
  const at = moved ? ` (${aeLookShortSha(binding)})` : "";
  const client = useQueryClient();
  const press = useAeLookPress(cardId, aeLookScope(binding));
  const { unsure, actedAt, done, yes: localYes } = press;
  const busy = press.act !== null;
  const root = useRef<HTMLDivElement>(null);
  const followPress = useAeLookInView(root, busy);
  const pullKey = ["ae-pr", binding.repo, binding.number] as const;
  const gate = useQuery({
    queryKey: gateKey(binding),
    queryFn: () => fetchAeLookGate(binding),
    enabled: Boolean(sessionId),
    retry: false,
    staleTime: 30_000,
  });

  const run = (act: AeLookAct, work: () => Promise<AeLookTaken>) => {
    followPress();
    void aeRunLookPress(client, { cardId, binding, act }, work, (refused) => {
      void client.invalidateQueries({ queryKey: AE_WAITING_QUERY_KEY });
      void client.invalidateQueries({ queryKey: gateKey(binding) });
      // The step on this card reads the yes too.
      if (sessionId) void client.invalidateQueries({ queryKey: aeProgressQueryKey(sessionId) });
      // The page's own read, even one on its way, may be older than what the server refused on.
      if (refused && act === "yes")
        client
          .cancelQueries({ queryKey: pullKey })
          .then(() =>
            client.fetchQuery({
              queryKey: pullKey,
              queryFn: () => fetchAePrCard(binding.repo, binding.number, true),
              // The app keeps a read for 30 s, and would hand that one back here.
              staleTime: 0,
            }),
          )
          .catch(() => {});
    });
  };
  const approve = () => {
    if (done || answered) return;
    run("approve", async () => {
      await approveAeLook(cardId, binding.sha);
      return { changed: { done: true }, onTaken: onAnswered };
    });
  };
  const merge = () => {
    if (!sessionId) return;
    run("yes", async () => {
      const yes = await sayAeMergeYes(binding, binding.sha, sessionId, true);
      const onTaken = () => {
        onAnswered?.();
        try {
          aeMarkMerging(
            client,
            { url: aeLookPrUrl(binding), repo: binding.repo, number: binding.number },
            yes,
            sessionId,
          );
        } catch {
          // Only the early guess is lost: the refetch after this call takes the card away.
        }
      };
      // A press held through GitHub's limit is no yes, and approves no look, until GitHub answers.
      if (yes.keptUntil !== undefined) return { changed: {}, onTaken };
      return { changed: { yes: { at: yes.at, look: yes.coversLook } }, onTaken };
    });
  };
  const takeBack = () =>
    run("take", async () => {
      await takeBackAeMergeYes(binding);
      return { changed: { yes: null, unsure: false } };
    });

  const read = gate.data;
  const fresh = read !== undefined && gate.dataUpdatedAt > actedAt;
  // Only a read taken past the gate's 30 s cache after the last call can say no yes is stored:
  // a cached events read from before a press answers no.
  const settled = read !== undefined && gate.dataUpdatedAt > actedAt + GATE_SETTLE_MS;
  const readNoYes = settled && read.head !== null && !read.ownerYes;
  const readYes = fresh && read.ownerYes && aeLookSameHead(binding, read.head);
  const yes = readNoYes
    ? null
    : (localYes ?? (readYes ? { at: null as number | null, look: read.lookApproved } : null));
  const lookOk =
    done ||
    (yes?.look ?? false) ||
    (fresh && read.lookApproved && aeLookSameHead(binding, read.head));
  const mayHaveYes = yes !== null || (unsure && !readNoYes);
  const own = !answered && !done && (ownPress !== null || stalled);
  const offer =
    !own &&
    !answered &&
    !done &&
    yes === null &&
    pictures &&
    Boolean(sessionId) &&
    aeLookFullSha(binding) &&
    read?.askMode === true;
  // A yes on a draft or a pull request that is not open is refused, so the card does not offer it.
  // A list, so a card that does not offer it watches nothing: the dock leaves the polling to any
  // other watcher of this read, and so this one also keeps the dock's pace after Update branch.
  const updating = (head: string | null) =>
    aeBranchUpdatePending(
      client.getQueryData<AeBranchUpdate>(["ae-pr-branch-update", binding.repo, binding.number]),
      head,
      Date.now(),
    );
  const pull = useQueries({
    queries: (offer ? [pullKey] : []).map((queryKey) => ({
      queryKey,
      queryFn: () =>
        fetchAePrCard(
          binding.repo,
          binding.number,
          updating(client.getQueryData<AePrCard>(queryKey)?.head_sha ?? null),
        ),
      refetchInterval: (query: { state: { data?: AePrCard } }) =>
        updating(query.state.data?.head_sha ?? null) ? 2_000 : AE_PR_POLL_MS,
      retry: false,
    })),
  }).at(0);
  // A read that fails leaves the yes on, whatever an older one said: the server checks again.
  const blocked = pull && !pull.isError ? aeLookBlocked(pull.data, lookOk) : null;
  // A yes read soon after Take it back may be the gate's cache from before it.
  const yesKnown = readNoYes || (readYes && (settled || press.failure?.lost === "yes"));
  const over =
    press.failure !== null &&
    aeLookRefusalOver(
      press.failure,
      { card: pull?.data, readAt: pull?.dataUpdatedAt ?? 0 },
      yesKnown,
    );
  const failure = over ? null : press.failure;
  const overAt = over ? press.failure!.at : null;
  useEffect(() => {
    if (overAt !== null) aeDropLookRefusal(client, cardId, overAt);
  }, [client, cardId, overAt]);
  const armedText =
    yes !== null
      ? aeLookArmedText(binding, yes.at === null ? null : aeClock(yes.at), lookOk)
      : null;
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
      title={lookOk && !done && !answered ? AE_LOOK_APPROVED_TITLE : undefined}
      className={cn(AE_BTN, offer || yes !== null ? AE_BTN_OTHER : AE_BTN_MAIN)}
      onClick={approve}
      aria-label={`Approve the look of ${aeLookRef(binding)} at ${aeLookShortSha(binding)}`}
      data-testid="ae-q-look-approve"
    >
      {done || (lookOk && !answered)
        ? "Approved"
        : answered
          ? "Answered"
          : `${offer || yes !== null ? AE_LOOK_APPROVE_ONLY : "Approve"}${at}`}
    </button>
  );

  return (
    <div
      ref={root}
      className="mt-1.5 mb-2"
      data-testid="ae-q-look"
      data-form={own ? "own" : yes !== null ? "armed" : offer ? "merge" : "plain"}
    >
      {own ? (
        <>
          <p
            className="mt-0 mb-1.5 text-[13px] text-amber-700 dark:text-[#e8a23a]"
            data-testid="ae-q-look-own-text"
          >
            {ownPress !== null ? aeLookOwnPressText(ownPress) : AE_LOOK_STALLED_TEXT}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <AeLookOwnMerge cardId={cardId} binding={binding} sessionId={sessionId} />
            {(stalled || mayHaveYes) && takeBackButton}
          </div>
          <div className="mt-1.5 flex">{prLine}</div>
        </>
      ) : armedText ? (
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
            {!lookOk && !answered && approveButton}
            {takeBackButton}
            {prLine}
          </div>
        </>
      ) : offer ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || blocked !== null}
              title={blocked ?? undefined}
              className={cn(AE_BTN, AE_BTN_MAIN, "inline-flex items-center gap-1.5")}
              onClick={merge}
              aria-label={`${AE_LOOK_MERGE_LABEL}: ${aeLookRef(binding)} at commit ${aeLookShortSha(binding)}`}
              data-testid="ae-q-look-merge"
            >
              <GitMergeIcon className="size-3.5 shrink-0" aria-hidden />
              {`${AE_LOOK_MERGE_LABEL}${at}`}
            </button>
            {approveButton}
            {mayHaveYes && takeBackButton}
          </div>
          <div className="mt-1.5 flex">{prLine}</div>
          <p className="mt-1 mb-0 text-[12.5px] text-muted-foreground" data-testid="ae-q-look-help">
            {blocked ?? AE_LOOK_MERGE_HELP}
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {approveButton}
          {mayHaveYes && takeBackButton}
          {prLine}
        </div>
      )}
      {moved && !answered && !done && (
        <p
          className="mt-1 mb-0 text-[12.5px] text-amber-700 dark:text-[#e8a23a]"
          data-testid="ae-q-look-moved"
        >
          {aeLookMovedText(pictured, binding.sha)}
        </p>
      )}
      {!answered && !done && yes === null && !press.act && <AeKeptEndedNote why={keptEnded} />}
      {press.act && (
        <p
          role="status"
          className="mt-1 mb-0 text-[12.5px] text-muted-foreground"
          data-testid="ae-q-look-pending"
        >
          {AE_LOOK_PENDING_TEXT[press.act]}
        </p>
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
