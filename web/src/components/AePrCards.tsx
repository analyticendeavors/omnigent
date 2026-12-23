// A card per pull request the session tracks, at the top of the session's
// GitHub panel: title and link, head branch, CI with counts, mergeability,
// review state, and a Merge button that asks once (method, then Confirm) and
// is disabled with the server's reason when CI is red or running, the branch
// conflicts, or protection blocks it. After a merge the card shows the result
// and offers "Mark session done" only when no other tracked pull request of the
// session is still open (patch P20, 2026-09-25, lib/aeReviewOffer.ts). Since
// 2026-11-30 the click calls omnigent-ae's done route (lib/aeSessionDone.ts):
// it sets `ae.status` to review and asks the session, in one fixed turn, to
// check for running work and ask the owner before it cleans anything up.
//
// Which pull requests: upstream's per-session tracking
// (https://github.com/omnigent-ai/omnigent/pull/6935), the `prs` list the
// panel already reads. What is on a card: omnigent-ae's `/v1/ae/prs` routes
// (lib/aePrs.ts). The owner merges from their phone while travelling, so every
// target was 44 px below the `md` breakpoint (40 px on a touch screen since
// P26). omnigent-ae patch P11, 2026-09-24. In a card under 30rem wide (a
// phone) the method is a segmented control (2026-09-25); the Merge button
// spanned such a card until P26 put it at the end of the status row.
//
// 2026-09-26, from the owner's screenshots of a 1100 px card: the confirm step is one
// row (the method toggle, Confirm merge, Cancel) that wraps to two only when it
// does not fit, and the offer after a merge reads "Mark session done" with a
// "frees a slot" hint; "Set this session to review" did not say what it does
// (the hint also names the cleanup question since 2026-11-30).
//
// 2026-09-27 (patch P26), the owner's second note that the cards waste space: at
// 1200 px every piece sat on its own full-width row. The chips, the outcome or
// the reason, and the action now share one status row
// (`data-testid="ae-pr-status-row"`) that wraps only when it does not fit, with
// the action at its right end; the merged line drops GitHub's "Pull Request
// successfully merged" echo; buttons are 32 px with a mouse and 40 px on a
// touch screen, as on the Dashboard; the card's padding and gaps are tighter.
//
// 2026-09-28, the owner: the confirm step says which method to use. The server
// recommends one (a merge commit when the head is a long-lived branch such as
// dev or release/x, else squash; `recommend_merge_method` in omnigent-ae's
// ae_omni_policies.prs); the toggle opens on it, its segment carries the
// reason as its title, and the reason is one muted line in the confirm step.
// The other method stays one tap away.
//
// 2026-10-14, the owner: a calmer card. The header leads with the pull request's
// state (open green, merged purple, as GitHub draws them), gives the title two
// lines and puts the repo and number beside it. A card whose Merge is live
// shows one Ready line; otherwise the chips are quiet (an icon and a word, a
// red tint only for a problem), since outlined chips read as buttons. The
// confirm step is a section of the card, not a box inside it: "Recommended"
// leads the reason line instead of tagging the toggle, and the button names
// the method and the base ("Squash into main"), the question line's job.
//
// 2026-10-21, the owner: the card under a chat message duplicated the action dock,
// so two Merge buttons showed at once. It is now a one-line receipt (state,
// number, title, a status word from lib/aePrReceipt.ts) that opens in place
// onto the detail with no Merge; the dock owns every live action. The panel's
// card keeps its Merge.

import { AeFixConflicts } from "@/components/aeProgress/AeFixConflicts";
import { useAeWaitingShown } from "@/lib/aeWaitingCards";
import { aeConflictItemFor } from "@/lib/aeWaitingInbox";
import { AE_BTN_OTHER, AE_CONFLICT_TEXT } from "@/lib/aeButtonLook";
import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import remarkBreaks from "remark-breaks";
import { defaultRemarkPlugins } from "streamdown";
import { MessageResponse } from "@/components/ai-elements/message";
import { AE_SESSION_LINK_COMPONENTS } from "@/components/blocks/AeSessionLink";
import { isPathologicalText, PlainTextFallback } from "@/components/blocks/ChatMarkdown";
import { Button } from "@/components/ui/button";
import { useAeMarkReady } from "@/hooks/useAeMarkReady";
import { useAeUpdateBranchMutation } from "@/hooks/useAeUpdateBranch";
import { AE_ICON_CHEVRON_RIGHT } from "@/lib/aeAgentsIcons";
import { aePrDeployQuery } from "@/lib/aePrDeploy";
import {
  AE_ICON_ALERT_CIRCLE,
  AE_ICON_CHECK,
  AE_ICON_CIRCLE_CHECK,
  AE_ICON_CIRCLE_DASHED,
  AE_ICON_CIRCLE_X,
  AE_ICON_CLOCK,
  AE_ICON_EXTERNAL_LINK,
  AE_ICON_LOADER,
  AE_ICON_MERGE,
  AE_ICON_PR_CLOSED,
  AE_ICON_PR_DRAFT,
  AE_ICON_PR_OPEN,
} from "@/lib/aePrIcons";
import {
  AE_MERGEABLE_TEXT,
  AE_PR_NOT_CONFIGURED,
  AE_REVIEW_TEXT,
  aeCiText,
  aeMergeLabel,
  aeReadyDetail,
  aeReadyToMerge,
  AE_PR_POLL_MS,
  type AeMergeMethod,
  type AeMergeResult,
  type AePrCard,
  AePrError,
  fetchAePrCard,
  fetchAePrCompliance,
  mergeAePr,
  parseAePrUrl,
  aePrConflicts,
} from "@/lib/aePrs";
import {
  type AePrReceipt,
  type AeReceiptTone,
  aePrReceipt,
  aeReceiptHint,
} from "@/lib/aePrReceipt";
import { cn } from "@/lib/utils";
import { useAeLowestOpenReceipt } from "@/lib/aeLastOpenReceipt";
import { aeMoreOpenText, aeStepsLeftText, useAeReviewOffer } from "@/lib/aeReviewOffer";
import { aeSessionDoneText, markAeSessionDone } from "@/lib/aeSessionDone";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";

// GitHub renders a single newline in a PR body as a line break; keep GFM too.
const AE_PR_BODY_REMARK_PLUGINS = [...Object.values(defaultRemarkPlugins), remarkBreaks];
// Chat-sized headings crowd a card, so a PR body's headings stay near body size.
const AE_PR_BODY_CLASS =
  "[&_:is(h1,h2,h3,h4)]:mt-3 [&_:is(h1,h2,h3,h4)]:mb-1 [&_:is(h1,h2)]:text-base [&_:is(h3,h4)]:text-sm";

/** Each tone has its own icon shape, so color is never the only signal. */
type Tone = "ok" | "wait" | "warn" | "muted" | "err";

const TONE_ICON: Record<Tone, AeTablerIconNode> = {
  ok: AE_ICON_CIRCLE_CHECK,
  wait: AE_ICON_CLOCK,
  warn: AE_ICON_ALERT_CIRCLE,
  muted: AE_ICON_CIRCLE_DASHED,
  err: AE_ICON_CIRCLE_X,
};

const TONE_ICON_CLASS: Record<Tone, string> = {
  ok: "text-emerald-600 dark:text-emerald-400",
  wait: "text-amber-600 dark:text-amber-400",
  warn: "text-amber-600 dark:text-amber-400",
  muted: "text-muted-foreground",
  err: "text-destructive",
};

function ciTone(state: AePrCard["ci"]["state"]): Tone {
  if (state === "passing") return "ok";
  if (state === "failing") return "err";
  if (state === "pending") return "wait";
  return "muted";
}

function mergeableTone(state: AePrCard["mergeable"]["state"]): Tone {
  if (state === "clean" || state === "merged") return "ok";
  if (state === "conflicted") return "err";
  if (state === "checking") return "wait";
  if (state === "draft" || state === "closed") return "muted";
  return "warn";
}

function reviewTone(state: AePrCard["review"]["state"]): Tone {
  if (state === "approved") return "ok";
  if (state === "changes_requested") return "err";
  if (state === "review_required") return "warn";
  return "muted";
}

/** A quiet status item, an icon and a word; only a problem gets color and a tint. */
function Chip({ tone, title, children }: { tone: Tone; title?: string; children: string }) {
  return (
    <span
      title={title}
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1 text-sm whitespace-nowrap",
        tone === "err"
          ? "rounded-full bg-destructive/10 px-2 font-medium text-destructive"
          : "text-muted-foreground",
      )}
    >
      <AeTablerSvg
        node={TONE_ICON[tone]}
        className={cn("size-3.5 shrink-0", TONE_ICON_CLASS[tone])}
      />
      {children}
    </span>
  );
}

/** GitHub's merged purple, the one upstream's GitHub panel gives its Merged badge. */
export const MERGED_TEXT = "text-purple-700 dark:text-purple-400";

/** `unknown`: no card read yet (loading, or the read failed), so no state is claimed. */
type PrState = "open" | "draft" | "merged" | "closed" | "unknown";

const STATE_ICON: Record<PrState, { node: AeTablerIconNode; tone: string; label: string }> = {
  open: {
    node: AE_ICON_PR_OPEN,
    tone: "text-emerald-600 dark:text-emerald-400",
    label: "Open pull request",
  },
  draft: { node: AE_ICON_PR_DRAFT, tone: "text-muted-foreground", label: "Draft pull request" },
  merged: { node: AE_ICON_MERGE, tone: MERGED_TEXT, label: "Merged pull request" },
  closed: { node: AE_ICON_PR_CLOSED, tone: "text-destructive", label: "Closed pull request" },
  unknown: { node: AE_ICON_PR_OPEN, tone: "text-muted-foreground", label: "Pull request" },
};

function prState(card: AePrCard | undefined, mergedHere: boolean): PrState {
  if (mergedHere || card?.state === "merged") return "merged";
  if (!card) return "unknown";
  if (card.state === "closed") return "closed";
  return card.draft ? "draft" : "open";
}

/** 32 px with a mouse, 40 px on a touch screen (the Dashboard's .btn, 2026-09-27). */
const TOUCH = "h-8 pointer-coarse:h-10";

/**
 * A status row item that stays beside the chips when it fits and takes a row
 * of its own when it does not (flex 1 1 auto, so it never squeezes to nothing).
 */
const ROW_PART = "flex min-w-0 flex-auto flex-wrap items-center gap-x-2 gap-y-1";

/** The method toggle's short labels; the confirm button names the method in full. */
const METHOD_SHORT: Record<AeMergeMethod, string> = { squash: "Squash", merge: "Merge commit" };

/** What the offer after a merge does, for its tooltip and the hint beside it. */
const DONE_TITLE =
  "Set this session's status to Review (done), which frees one of your slots, and ask it whether to clean up its temporary files";

/** The all-clear status: one line in place of three green chips. */
function ReadyLine({ card }: { card: AePrCard }) {
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm" data-testid="ae-pr-ready">
      <AeTablerSvg
        node={AE_ICON_CIRCLE_CHECK}
        className={cn("size-3.5 shrink-0", TONE_ICON_CLASS.ok)}
      />
      <span className="font-medium text-foreground">Ready to merge</span>
      {aeReadyDetail(card).map((part) => (
        <span key={part} className="text-muted-foreground">
          <span aria-hidden="true">· </span>
          {part}
        </span>
      ))}
    </p>
  );
}

function Chips({ card }: { card: AePrCard }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="ae-pr-chips">
      <Chip tone={ciTone(card.ci.state)}>{aeCiText(card.ci)}</Chip>
      <Chip tone={mergeableTone(card.mergeable.state)} title={card.mergeable.detail}>
        {AE_MERGEABLE_TEXT[card.mergeable.state]}
      </Chip>
      <Chip tone={reviewTone(card.review.state)}>{AE_REVIEW_TEXT[card.review.state]}</Chip>
    </div>
  );
}

/**
 * A pull request that conflicts with its base, in red; Fix conflicts once the server lists it as
 * a waiting conflict its chat may be asked to fix (an idle chat, after a grace period).
 */
function ConflictLine({ card }: { card: AePrCard }) {
  const item = aeConflictItemFor(useAeWaitingShown(), card.url);
  return (
    <div className={cn(ROW_PART, "text-sm")} data-testid="ae-pr-conflict">
      <span className={cn("font-medium", AE_CONFLICT_TEXT)}>
        Merge conflicts with {card.base_ref}
      </span>
      {item?.can_fix && item.session_id && (
        <span className="ml-auto">
          <AeFixConflicts
            sessionId={item.session_id}
            prUrl={card.url}
            sentAt={item.fix_sent_at}
            fixing={Boolean(item.fixing)}
            sentTo={item.fix_sent_to}
            sentToTitle={item.fix_sent_to_title}
            nowMs={Date.now()}
          />
        </span>
      )}
    </div>
  );
}

function MergedNote({
  result,
  sessionId,
  tracked,
}: {
  result: AeMergeResult;
  sessionId?: string;
  tracked?: readonly { url: string }[];
}) {
  const queryClient = useQueryClient();
  const hintId = useId();
  const offer = useAeReviewOffer(sessionId, result, tracked);
  const review = useMutation({
    mutationFn: () => markAeSessionDone(sessionId!),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversations"] }),
  });
  const how = result.method === "squash" ? "squashed" : "merge commit";
  // GitHub's own message ("Pull Request successfully merged") only repeats
  // this line, so it is not shown (2026-09-27).
  return (
    <div role="status" className={cn(ROW_PART, "text-sm")}>
      <span className={cn("font-medium", MERGED_TEXT)} data-testid="ae-pr-merged">
        Merged ({how})
        {result.sha && (
          <>
            {" "}
            <span className="font-mono">{result.sha.slice(0, 7)}</span>
          </>
        )}
      </span>
      {offer.kind === "open" && (
        <span className="text-muted-foreground" data-testid="ae-pr-more-open">
          {aeMoreOpenText(offer.count)}.
        </span>
      )}
      {offer.kind === "steps" && (
        <span className="text-muted-foreground" data-testid="ae-pr-steps-left">
          {aeStepsLeftText(offer.count)}.
        </span>
      )}
      {sessionId &&
        result.session?.offer_review &&
        offer.kind === "offer" &&
        (review.isSuccess ? (
          <span className="text-muted-foreground">{aeSessionDoneText(review.data)}</span>
        ) : (
          <>
            {/* Optional, so an outline button, with the hint on screen for touch. On a
                narrow card the hint goes under the button so it stays on one line. */}
            <span className="flex flex-col items-start gap-1 @[30rem]/aepr:ml-auto @[30rem]/aepr:flex-row @[30rem]/aepr:items-center @[30rem]/aepr:gap-x-2">
              <Button
                variant="outline"
                className={TOUCH}
                disabled={review.isPending}
                onClick={() => review.mutate()}
                title={DONE_TITLE}
                aria-describedby={hintId}
                data-testid="ae-pr-set-review"
              >
                Mark session done
              </Button>
              <span id={hintId} className="text-sm text-muted-foreground">
                frees a slot, asks to clean up
              </span>
            </span>
            {review.isError && (
              <p role="alert" className="basis-full text-destructive">
                {review.error.message}
              </p>
            )}
          </>
        ))}
    </div>
  );
}

export function ConfirmMerge({
  card,
  updateWaiting,
  sessionId,
  onCancel,
  onMerged,
  onRefused,
}: {
  card: AePrCard;
  updateWaiting: boolean;
  sessionId?: string;
  onCancel: () => void;
  onMerged: (result: AeMergeResult) => void;
  /** Every refusal; `shown` is false once this confirm, which would say why, is gone. */
  onRefused?: (error: Error, shown: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const methods = card.merge.methods;
  const { recommended_method: recommended, recommended_reason: why } = card.merge;
  const [method, setMethod] = useState<AeMergeMethod>(
    recommended && methods.includes(recommended)
      ? recommended
      : (card.merge.default_method ?? methods[0]),
  );
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const merge = useMutation({
    // Kept for the page's life: the chat's fold leaves a card merged here unfolded.
    mutationKey: ["ae-pr-merge", card.repo, card.number],
    gcTime: Infinity,
    mutationFn: () => mergeAePr(card, method, sessionId),
    onSuccess: (result) => {
      onMerged(result);
      void queryClient.invalidateQueries({ queryKey: ["ae-pr", card.repo, card.number] });
    },
    onError: (error) => {
      onRefused?.(error, shown.current);
      // A refused merge (gate shut, head moved) carries the fresh card.
      if (error instanceof AePrError && error.card) {
        queryClient.setQueryData(["ae-pr", card.repo, card.number], error.card);
      }
    },
  });
  // The dock and the card can both show this confirm; one merge at a time.
  const merging = useIsMutating({ mutationKey: ["ae-pr-merge", card.repo, card.number] }) > 0;
  const label = aeMergeLabel(method, card.base_ref);
  const choice = methods.length > 1 && Boolean(recommended && methods.includes(recommended));
  // One method, no toggle: from 30rem the reason and the two buttons share one row.
  const oneRow = methods.length === 1 && Boolean(why);
  return (
    <div
      role="group"
      aria-label="Confirm merge"
      className={cn(
        "flex flex-col gap-2 border-t border-border pt-2",
        oneRow && "@[30rem]/aepr:flex-row @[30rem]/aepr:flex-wrap @[30rem]/aepr:items-center",
      )}
    >
      {why && (
        <p
          className={cn(
            "text-sm text-muted-foreground wrap-anywhere",
            // At least 12rem: a long branch in the button label wraps the buttons below.
            oneRow && "@[30rem]/aepr:min-w-[12rem] @[30rem]/aepr:flex-1",
          )}
          data-testid="ae-pr-recommended-why"
        >
          {/* With one method there is nothing to recommend, only the reason. */}
          {choice && (
            <>
              <span className="font-medium text-foreground">Recommended</span>
              {" · "}
            </>
          )}
          {why}
        </p>
      )}
      {/* One row: the toggle on the left, Cancel and the confirm button at the
          right end. Under 30rem the toggle takes its own row and the two
          buttons share the next (2026-09-26). */}
      <div
        className={cn("flex flex-wrap items-center gap-2", oneRow && "@[30rem]/aepr:flex-none")}
        data-testid="ae-pr-confirm-row"
      >
        {methods.length > 1 && (
          // A segmented control, not buttons: one track, the chosen method filled
          // and ticked, so it cannot be mistaken for Confirm or Cancel.
          <div
            role="radiogroup"
            aria-label="Merge method"
            className="flex basis-full gap-0.5 rounded-lg border border-border bg-muted p-0.5 @[30rem]/aepr:basis-auto"
          >
            {methods.map((option) => {
              const checked = option === method;
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={merge.isPending}
                  className={cn(
                    "inline-flex h-11 min-w-0 flex-auto cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-ui whitespace-nowrap @[30rem]/aepr:px-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 md:h-[1.625rem]",
                    checked
                      ? "bg-background font-semibold text-foreground shadow-sm ring-1 ring-foreground/20 dark:bg-foreground/20"
                      : "font-medium text-muted-foreground hover:text-foreground",
                  )}
                  title={option === recommended && why ? why : undefined}
                  onClick={() => setMethod(option)}
                >
                  {/* Unticked: gone on a phone, a blank on wider cards (steady width). */}
                  <AeTablerSvg
                    node={AE_ICON_CHECK}
                    className={cn(
                      "size-3.5 shrink-0",
                      !checked && "hidden @[30rem]/aepr:invisible @[30rem]/aepr:block",
                    )}
                  />
                  <span className="truncate">{METHOD_SHORT[option]}</span>
                </button>
              );
            })}
          </div>
        )}
        {/* Cancel stays compact; the confirm button takes the rest of a narrow
            row, since its label carries the branch name. */}
        <div className="flex min-w-0 flex-1 justify-end gap-2">
          {/* 2A: Cancel outlined at a 3:1 edge, the merge filled. */}
          <Button
            type="button"
            variant="outline"
            className={cn(TOUCH, "flex-none", AE_BTN_OTHER)}
            disabled={merge.isPending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className={cn(TOUCH, "min-w-0 flex-1 font-semibold @[30rem]/aepr:flex-none")}
            disabled={merging || updateWaiting || !card.merge.allowed}
            title={label}
            onClick={() => merge.mutate()}
          >
            {merging && <AeTablerSvg node={AE_ICON_LOADER} className="size-3.5 animate-spin" />}
            <span className="truncate">{label}</span>
          </Button>
        </div>
      </div>
      {merge.isError && (
        <p
          role="alert"
          className={cn("text-sm text-destructive", oneRow && "@[30rem]/aepr:basis-full")}
        >
          Not merged: {merge.error.message}
        </p>
      )}
    </div>
  );
}

// A finished body renders static (no streaming repair); a huge one stays plain text.
function AePrBody({ body }: { body: string | null | undefined }) {
  if (!body) return <p>No description provided.</p>;
  if (isPathologicalText(body)) return <PlainTextFallback text={body} />;
  return (
    <MessageResponse
      className={AE_PR_BODY_CLASS}
      components={AE_SESSION_LINK_COMPONENTS}
      mode="static"
      remarkPlugins={AE_PR_BODY_REMARK_PLUGINS}
    >
      {body}
    </MessageResponse>
  );
}

function ReviewDetails({ card }: { card: AePrCard }) {
  // The markdown pipeline runs only once Review details is opened.
  const [open, setOpen] = useState(false);
  const ready = useAeMarkReady(card);
  return (
    <details
      className="min-w-0 text-sm"
      data-testid="ae-pr-review-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer py-1">Review details</summary>
      <div className="flex min-w-0 flex-col gap-2 py-2">
        <p className="text-muted-foreground">
          {card.head_ref} → {card.base_ref}
          {card.changed_files !== undefined && ` · ${card.changed_files} files`}
          {card.additions !== undefined && ` · +${card.additions}`}
          {card.deletions !== undefined && ` · −${card.deletions}`}
        </p>
        <div className="max-h-72 overflow-y-auto" data-testid="ae-pr-body">
          {open && <AePrBody body={card.body} />}
        </div>
        {/* The server reads neither for a pull request merged over an hour ago (2026-12-22). */}
        {!(
          card.state === "merged" &&
          card.ci.state === "unknown" &&
          card.review.state === "unknown"
        ) && (
          <p className="text-muted-foreground">
            {aeCiText(card.ci)} · {AE_REVIEW_TEXT[card.review.state]}
          </p>
        )}
        {card.state === "open" && card.draft && (
          <>
            <p className="text-muted-foreground">
              Marking ready opens this change for review. It does not merge it.
            </p>
            <Button
              className={cn(TOUCH, "self-start")}
              disabled={ready.busy || !card.head_sha}
              onClick={() => ready.mutate()}
            >
              {ready.busy ? "Marking ready…" : "Mark ready for review"}
            </Button>
          </>
        )}
        {ready.isError && (
          <p role="alert" className="text-destructive">
            {ready.error.message}
          </p>
        )}
      </div>
    </details>
  );
}

function ComplianceReview({ card }: { card: AePrCard }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["ae-pr-compliance", card.repo, card.number, card.head_sha],
    queryFn: () => fetchAePrCompliance(card.repo, card.number),
    enabled: open,
    refetchInterval: open ? AE_PR_POLL_MS : false,
    retry: false,
  });
  const report = query.data?.report;
  const current = report?.revision === "current" && report.reviewed_sha === card.head_sha;
  const verdict = query.isError
    ? "Last fetched report"
    : report?.verdict === "approved"
      ? "Approved report"
      : report?.verdict === "blocked"
        ? "Blocking findings"
        : "Verdict unclear";
  return (
    <details
      className="min-w-0 text-sm"
      data-testid="ae-pr-compliance"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer py-1">
        AE compliance review
        {report && <span className="ml-2 text-muted-foreground">{verdict}</span>}
      </summary>
      {open && (
        <div className="flex min-w-0 flex-col gap-2 py-2">
          {query.isPending && <p role="status">Reading compliance review...</p>}
          {query.isError && (
            <p role="alert" className="text-destructive">
              Could not refresh compliance review: {query.error.message}
            </p>
          )}
          {query.isSuccess && !report && <p>No AE compliance review posted yet.</p>}
          {report && (
            <>
              <p
                className={
                  current && !query.isError
                    ? "text-muted-foreground"
                    : "text-amber-700 dark:text-amber-400"
                }
              >
                {query.isError
                  ? "Report refresh failed. Approval for the current revision is unverified."
                  : current
                    ? `Reviewed revision ${report.reviewed_sha?.slice(0, 7)} matches this branch.`
                    : report.revision === "stale"
                      ? "This report covers an older revision. Review the current changes again."
                      : report.reviewed_sha
                        ? "Report revision does not match this card. Refresh the branch before relying on approval."
                        : "Reviewed revision not recorded. Approval for this revision is unverified."}
              </p>
              <p className="text-muted-foreground">
                Updated{" "}
                <time dateTime={report.updated_at}>
                  {new Date(report.updated_at).toLocaleString()}
                </time>
                {" · "}
                <a href={report.url} target="_blank" rel="noreferrer" className="underline">
                  Source comment
                </a>
              </p>
              <div
                className="max-h-96 min-w-0 overflow-auto wrap-anywhere"
                data-testid="ae-pr-compliance-body"
              >
                {isPathologicalText(report.body) ? (
                  <pre className="whitespace-pre-wrap font-sans text-sm">{report.body}</pre>
                ) : (
                  <AePrBody body={report.body} />
                )}
              </div>
            </>
          )}
          <Button
            variant="outline"
            className={cn(TOUCH, "self-start")}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? "Refreshing..." : "Refresh review"}
          </Button>
        </div>
      )}
    </details>
  );
}

/** The receipt's icon and word colors; `done` draws a solid purple icon and a quiet word. */
const RECEIPT_ICON_CLASS: Record<AeReceiptTone, string> = {
  gray: TONE_ICON_CLASS.muted,
  amber: TONE_ICON_CLASS.wait,
  red: TONE_ICON_CLASS.err,
  blue: "text-blue-600 dark:text-blue-400",
  green: TONE_ICON_CLASS.ok,
  purple: MERGED_TEXT,
  done: MERGED_TEXT,
};

const RECEIPT_WORD_CLASS: Record<AeReceiptTone, string> = {
  ...RECEIPT_ICON_CLASS,
  done: "text-muted-foreground",
};

/** A ring with an arrow (in play), a dashed ring (draft), or a solid circle with a check (done). */
function ReceiptIcon({ receipt, label }: { receipt: AePrReceipt; label: string }) {
  const filled = receipt.icon === "filled";
  return (
    <span className="flex shrink-0 items-center" title={label}>
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-icon={receipt.icon}
        className={cn("size-4", RECEIPT_ICON_CLASS[receipt.tone])}
      >
        <circle
          cx="8"
          cy="8"
          r="6.75"
          fill={filled ? "currentColor" : "none"}
          strokeDasharray={receipt.icon === "dashed" ? "2.4 2.1" : undefined}
        />
        {filled ? (
          <path d="M5.2 8.2l1.9 1.9l3.7 -3.9" className="stroke-background" strokeWidth={1.75} />
        ) : (
          <path d="M8 11v-5.6M5.7 7.6l2.3 -2.3l2.3 2.3" />
        )}
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * One pull request's card. `panel` is the GitHub panel's full card with Merge.
 * `inline` is the receipt under a chat message: one row (state, number, title,
 * status word) that opens in place onto the card's detail, never with Merge,
 * since the action dock owns it; it stays silent on an error or a missing token
 * (the panel already says so). `fold` is that detail alone, for a line of the
 * merged fold that already names the pull request.
 */
export function AePrCardView({
  repo,
  number,
  url,
  sessionId,
  tracked,
  first = false,
  variant = "panel",
}: {
  repo: string;
  number: number;
  url: string;
  sessionId?: string;
  /** The session's tracked pull requests, when the caller holds the list. */
  tracked?: readonly { url: string }[];
  first?: boolean;
  variant?: "panel" | "inline" | "fold";
}) {
  const panel = variant === "panel";
  const [toggled, setToggled] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [mergedByCard, setMergedByCard] = useState<AeMergeResult | null>(null);
  const [updateDelayed, setUpdateDelayed] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("");
  const queryClient = useQueryClient();
  const queryKey = ["ae-pr", repo, number] as const;
  const updateKey = useMemo(() => ["ae-pr-branch-update", repo, number] as const, [repo, number]);
  // A merge from the dock (or the panel) on this page: the receipt shows its
  // note, which carries the after-merge offer, unless another session made it.
  const mergedElsewhere = useMutationState({
    filters: { mutationKey: ["ae-pr-merge", repo.toLowerCase(), number], status: "success" },
    select: (mutation) => mutation.state.data as AeMergeResult,
  }).filter((done) => !done.session || done.session.id === sessionId);
  const result = panel ? mergedByCard : (mergedElsewhere.at(-1) ?? null);
  // A merged receipt opens on its own only when it offers Mark session done,
  // and only the lowest such receipt on the page (lib/aeLastOpenReceipt.ts).
  // Derived while rendering, so the frame that first says "merged" is already
  // open (an effect left one collapsed frame, which flaked CI, 2026-11-09).
  const inlineMerge = variant === "inline" && result?.session?.offer_review ? result : null;
  const offer = useAeReviewOffer(
    variant === "inline" ? sessionId : undefined,
    inlineMerge,
    tracked,
  );
  const offersDone = !!sessionId && !!inlineMerge && offer.kind === "offer";
  const [receiptEl, setReceiptEl] = useState<HTMLElement | null>(null);
  const autoOpen = useAeLowestOpenReceipt(receiptEl, offersDone);
  // A tap from before the offer appeared must not hide it.
  const [offeredBefore, setOfferedBefore] = useState(offersDone);
  if (offersDone !== offeredBefore) {
    setOfferedBefore(offersDone);
    if (offersDone) setToggled(null);
  }
  const open = toggled ?? autoOpen;
  // Inline and panel cards share the operation, including when one mounts mid-update.
  const { data: branchUpdate } = useQuery<{ sha: string; started: number } | null>({
    queryKey: updateKey,
    queryFn: () => null,
    initialData: null,
    enabled: false,
    staleTime: Infinity,
  });
  const updating = useIsMutating({ mutationKey: updateKey });
  const query = useQuery({
    queryKey,
    queryFn: () => fetchAePrCard(repo, number, branchUpdate !== null),
    refetchInterval: () =>
      branchUpdate ? (Date.now() - branchUpdate.started < 60_000 ? 2_000 : false) : AE_PR_POLL_MS,
    retry: false,
  });
  // The dock's deploy query: the receipt says "live" once the release runs the merge.
  const merged = result !== null || query.data?.state === "merged";
  const deploy = useQuery(aePrDeployQuery(repo, number, variant === "inline" && merged));
  const update = useAeUpdateBranchMutation(repo, number);
  useEffect(() => {
    if (branchUpdate && query.data?.head_sha && query.data.head_sha !== branchUpdate.sha) {
      queryClient.setQueryData(updateKey, null);
      setUpdateMessage("Branch revision changed. Check the new results before merging.");
    } else if (branchUpdate && query.data && query.data.state !== "open") {
      queryClient.setQueryData(updateKey, null);
      setUpdateMessage("The pull request closed while the update was pending.");
    }
  }, [branchUpdate, query.data, queryClient, updateKey]);
  const updateWaiting = updating > 0 || branchUpdate !== null;
  useEffect(() => {
    setUpdateDelayed(false);
    if (!branchUpdate) return;
    const timeout = window.setTimeout(
      () => setUpdateDelayed(true),
      Math.max(0, 60_000 - (Date.now() - branchUpdate.started)),
    );
    return () => window.clearTimeout(timeout);
  }, [branchUpdate]);
  if (!panel && !query.data && (query.isError || query.isPending)) return null;
  if (query.error instanceof AePrError && query.error.code === AE_PR_NOT_CONFIGURED) {
    // Said once for the list, not once per pull request.
    return first ? (
      <p className="text-ui text-muted-foreground" data-testid="ae-pr-off">
        Merge is off: the server has no GitHub token (deploy/README.md, "The GitHub token").
      </p>
    ) : null;
  }
  const card = query.data;
  const shown = prState(card, result !== null);
  const state = STATE_ICON[shown];
  // The panel's card names its branches too, on the repo's line: a line of
  // their own made a narrow panel card five rows tall.
  const branch =
    panel && card?.head_ref
      ? `${card.head_ref}${card.base_ref ? ` → ${card.base_ref}` : ""}`
      : null;
  const repoRef = `${repo.split("/").pop()} #${number}`;
  const detail = (
    <>
      {query.isPending && (
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          <AeTablerSvg node={AE_ICON_LOADER} className="size-3.5 animate-spin" /> Reading GitHub…
        </span>
      )}
      {query.isError && !card && (
        <p role="alert" className="text-sm text-destructive">
          {query.error.message}
        </p>
      )}
      {card && (
        <>
          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-1"
            data-testid="ae-pr-status-row"
          >
            {result ? (
              <MergedNote result={result} sessionId={sessionId} tracked={tracked} />
            ) : card.state === "merged" ? (
              <p className={cn("text-sm font-medium", MERGED_TEXT)} data-testid="ae-pr-merged">
                Merged
              </p>
            ) : card.state === "closed" ? (
              <p className="text-sm text-muted-foreground" data-testid="ae-pr-closed">
                Closed without merging
              </p>
            ) : (
              <>
                {aeReadyToMerge(card) ? <ReadyLine card={card} /> : <Chips card={card} />}
                {aePrConflicts(card) && <ConflictLine card={card} />}
                {!confirming && (
                  <div className={ROW_PART}>
                    {!card.merge.allowed && card.merge.reason && (
                      <p
                        className="text-sm text-amber-700 dark:text-amber-400"
                        data-testid="ae-pr-why"
                      >
                        {card.merge.reason}
                      </p>
                    )}
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      {card.update_branch && (
                        <Button
                          variant="outline"
                          className={TOUCH}
                          disabled={
                            updateDelayed
                              ? query.isFetching
                              : updateWaiting || !card.update_branch.allowed || !card.head_sha
                          }
                          title={
                            card.update_branch.reason ??
                            `Merge ${card.base_ref} into ${card.head_ref}`
                          }
                          onClick={() =>
                            updateDelayed ? void query.refetch() : update.mutate(card)
                          }
                        >
                          {updateDelayed
                            ? "Check update"
                            : updateWaiting
                              ? "Updating branch..."
                              : "Update branch"}
                        </Button>
                      )}
                      {panel && (
                        <Button
                          className={cn(TOUCH, "ml-auto")}
                          disabled={!card.merge.allowed || updateWaiting}
                          title={
                            card.merge.allowed
                              ? `Merge #${number}`
                              : (card.merge.reason ?? undefined)
                          }
                          onClick={() => setConfirming(true)}
                        >
                          <AeTablerSvg node={AE_ICON_MERGE} className="size-3.5" />
                          Merge
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
          {(branchUpdate || updateMessage) && (
            <p role="status" className="text-sm text-muted-foreground">
              {updateDelayed
                ? "GitHub has not confirmed a new revision yet. Check update to refresh."
                : branchUpdate
                  ? "Branch update requested. Waiting for GitHub..."
                  : updateMessage}
            </p>
          )}
          {update.isError && (
            <p role="alert" className="text-sm text-destructive">
              Branch update failed: {update.error.message}
            </p>
          )}
          {branchUpdate && query.isError && (
            <p role="alert" className="text-sm text-destructive">
              Could not check the branch update: {query.error.message}
            </p>
          )}
          <ReviewDetails card={card} />
          <ComplianceReview card={card} />
          {panel && !result && confirming && (
            <ConfirmMerge
              card={card}
              updateWaiting={updateWaiting}
              sessionId={sessionId}
              onCancel={() => setConfirming(false)}
              onMerged={(done) => {
                setMergedByCard(done);
                setConfirming(false);
              }}
            />
          )}
          {variant === "inline" && (
            // Where to act, and the way out to GitHub.
            <p
              className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
              data-testid="ae-pr-receipt-foot"
            >
              {!result && aeReceiptHint(card) && <span>{aeReceiptHint(card)}</span>}
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="ml-auto flex shrink-0 items-center gap-1 hover:text-foreground hover:underline"
                title={`Open ${repo} #${number} on GitHub`}
                data-testid="ae-pr-meta"
              >
                {repoRef}
                <AeTablerSvg node={AE_ICON_EXTERNAL_LINK} className="size-3 shrink-0" />
              </a>
            </p>
          )}
        </>
      )}
    </>
  );
  if (variant === "fold") {
    return (
      <article
        data-testid="ae-pr-inline"
        data-pr={url}
        className="@container/aepr flex flex-col gap-1.5 rounded-lg border border-border bg-background px-3 py-2"
      >
        {detail}
      </article>
    );
  }
  if (variant === "inline") {
    if (!card) return null;
    const receipt = aePrReceipt(card, {
      deploy: deploy.data,
      mergedHere: result !== null,
    });
    return (
      <article
        ref={setReceiptEl}
        data-testid="ae-pr-inline"
        data-pr={url}
        // A set width, not max-w only: the container ignores its content, so
        // the chat's w-fit bubble would shrink the card to the message text.
        className="@container/aepr mt-2 flex w-full flex-col rounded-lg border border-border bg-background"
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setToggled(!open)}
          data-testid="ae-pr-receipt"
          data-tone={receipt.tone}
          className="flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <span className="flex" data-testid="ae-pr-state" data-pr-state={shown}>
            <ReceiptIcon receipt={receipt} label={state.label} />
          </span>
          <span
            className={cn("min-w-0 flex-1 truncate", receipt.dim && "text-muted-foreground")}
            title={card.title}
          >
            <span className="font-semibold">#{number}</span> {card.title}
          </span>
          <span
            className={cn("shrink-0 whitespace-nowrap", RECEIPT_WORD_CLASS[receipt.tone])}
            data-testid="ae-pr-receipt-word"
          >
            {receipt.word}
          </span>
          <AeTablerSvg
            node={AE_ICON_CHEVRON_RIGHT}
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
        </button>
        {open && (
          <div
            className="flex min-w-0 flex-col gap-1.5 border-t border-border px-3 py-2"
            data-testid="ae-pr-receipt-body"
          >
            {detail}
          </div>
        )}
      </article>
    );
  }
  return (
    <article
      data-testid="ae-pr-card"
      data-pr={url}
      className="@container/aepr flex flex-col gap-1.5 rounded-lg border border-border bg-background px-3 py-2"
    >
      {/* One link for the whole header: the state, the title on up to two
          lines, then the repo and number under it. */}
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="group grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 text-ui"
      >
        <span
          className="flex h-[1lh] items-center"
          title={state.label}
          data-testid="ae-pr-state"
          data-pr-state={shown}
        >
          <AeTablerSvg node={state.node} className={cn("size-4 shrink-0", state.tone)} />
          <span className="sr-only">{state.label}</span>
        </span>
        <span className="line-clamp-2 font-medium wrap-anywhere group-hover:underline">
          {card?.title ?? url}
        </span>
        <span
          className="col-start-2 flex min-w-0 items-center"
          title={repo}
          data-testid="ae-pr-meta"
        >
          <span className="flex min-w-0 items-center gap-1 text-sm whitespace-nowrap text-muted-foreground">
            <span className="shrink-0">{repoRef}</span>
            {branch && (
              <>
                <span aria-hidden="true">·</span>
                <span className="min-w-0 truncate font-mono">{branch}</span>
              </>
            )}
            <AeTablerSvg node={AE_ICON_EXTERNAL_LINK} className="size-3 shrink-0" />
          </span>
        </span>
      </a>
      {/* Everything under the header lines up with the title, not the icon. */}
      <div className="flex min-w-0 flex-col gap-1.5 pl-6">{detail}</div>
    </article>
  );
}

/**
 * The cards for every github.com pull request in `prs` (the panel's tracked
 * list), newest first as upstream orders them; nothing when there are none.
 */
export function AePrCards({
  sessionId,
  prs,
}: {
  sessionId: string;
  prs: readonly { url: string }[] | undefined;
}) {
  const refs = useMemo(() => {
    const seen = new Set<string>();
    const out: { url: string; repo: string; number: number }[] = [];
    for (const pr of prs ?? []) {
      const parsed = parseAePrUrl(pr.url);
      if (!parsed || seen.has(pr.url)) continue;
      seen.add(pr.url);
      out.push({ url: pr.url, ...parsed });
    }
    return out;
  }, [prs]);
  if (refs.length === 0) return null;
  return (
    <section
      aria-label="Pull requests"
      data-testid="ae-pr-cards"
      className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-b border-border p-2"
    >
      {refs.map((ref, index) => (
        <AePrCardView
          key={ref.url}
          sessionId={sessionId}
          tracked={prs}
          first={index === 0}
          {...ref}
        />
      ))}
    </section>
  );
}
