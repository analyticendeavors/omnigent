// The action dock: what waits on the user in this chat (a question, a pull
// request ready to merge or still open, a merge on its way to the box), inside the composer's
// workspace bar, and an account near its usage limit. The bar's first row holds
// the chat's progress, when it has a record, and the caret. While something
// waits a second row holds the most urgent item with its button and a badge per
// other kind. The caret opens one tray above the bar: the list, then the
// progress timeline. A question hides while its own card is on screen; every
// other item stays, wherever the feed is scrolled. Nothing waiting and no
// progress draws nothing.

import { QueryClientContext, useIsMutating, useQueryClient } from "@tanstack/react-query";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmMerge, MERGED_TEXT } from "@/components/AePrCards";
import { AeDockChildPrompt } from "@/components/AeDockChildPrompt";
import { AeQueuedAnswers } from "@/components/aeProgress/AeQueuedAnswers";
import { AeHandedOffBand } from "@/components/aeProgress/AeHandedOffBand";
import { AeProgressSheet } from "@/components/aeProgress/AeProgressSheet";
import { AeProgressTrack, useAeProgressNow } from "@/components/aeProgress/AeProgressTrack";
import { AeYourMovePill } from "@/components/aeProgress/AeYourMovePill";
import { useAeDockReveal } from "@/lib/aeDockReveal";
import { AePrLinkHoverCard } from "@/components/AePrLinkHoverCard";
import { COMPOSER_CONTENT_INSET_CLASS } from "@/components/composer/ChatComposer";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { showToast } from "@/components/ui/toast";
import { aeShowMergeRefused } from "@/lib/aeProgressMergeRefusal";
import {
  useAeActionDockItems,
  useAeChatPopups,
  useAeQuestionsOnScreen,
} from "@/hooks/useAeActionDockItems";
import { useAeDockLift } from "@/hooks/useAeDockLift";
import { useAeMarkReady } from "@/hooks/useAeMarkReady";
import { useAeClosedCards } from "@/hooks/useAeClosedCards";
import { useAeProgress } from "@/hooks/useAeProgress";
import { useAeSwitchClaudeAccount } from "@/hooks/useAeSwitchClaudeAccount";
import { useAeUpdateBranch } from "@/hooks/useAeUpdateBranch";
import { useIsMobileViewport } from "@/hooks/useIsMobileViewport";
import { aeChatColumn } from "@/lib/aeFullPane";
import { aeTrayShare } from "@/lib/aeTrayFit";
import { isAeSplitPane } from "@/lib/aeSplitLayout";
import {
  type AeBranchUpdate,
  type AeDockDraft,
  type AeDockItem,
  type AeDockLimit,
  type AeDockKind,
  type AeDockWaiting,
  aeBranchUpdatePending,
  aeDeployText,
  aeDockChildPromptText,
  aeDockCountText,
  aeDockSummary,
  aeDraftText,
  aeMergeText,
  aeTrayMaxHeight,
  aeWaitingText,
} from "@/lib/aeActionDock";
import {
  AE_ICON_ARROW_DOWN,
  AE_ICON_ARROWS_EXCHANGE,
  AE_ICON_CHEVRON_UP,
  AE_ICON_GAUGE,
  AE_ICON_HELP_CIRCLE,
  AE_ICON_MESSAGE_PLUS,
  AE_ICON_ROCKET,
  AE_ICON_SPARKLES,
  AE_ICON_USER_SHARE,
  AE_ICON_X,
} from "@/lib/aeActionDockIcons";
import { AE_ICON_CHEVRON_DOWN } from "@/lib/aeAgentsIcons";
import { AE_ICON_CHECK, AE_ICON_MERGE, AE_ICON_PR_DRAFT, AE_ICON_PR_OPEN } from "@/lib/aePrIcons";
import { AeLimitHoverCard } from "@/components/AeLimitHoverCard";
import {
  aeCompactText,
  aeCompactTokens,
  aeSnoozeFailureIsQuiet,
  postAeHandoffSnooze,
} from "@/lib/aeCompactSuggestion";
import { aeLimitGateShort, aeLimitGateText } from "@/lib/aeLimitGate";
import { aeProgressShows, aeWaitWord } from "@/lib/aeProgress";
import {
  aeChatQuestions,
  aeOnYouParts,
  aeWaitingIsOwn,
  aeWaitingOrder,
  useAeCardHold,
  useAeWaitingList,
  useAeWaitingShown,
} from "@/lib/aeWaitingCards";
import { aeWaitsOnOwner } from "@/lib/aeWaitsOnOwner";
import { aeActInFlight } from "@/lib/aeServerQueue";
import { useAeMasterChatIdIfCached } from "@/lib/aeMasterCard";
import {
  aeHandedOffHoldKey,
  aeHandedOffItems,
  aeHandedOffQueued,
  useAeOpenedChatIds,
} from "@/lib/aeFamilyHandedOff";
import { useAeFamilyChildIds } from "@/lib/aeFamilyWaiting";
import {
  aeConflictItemFor,
  aeGettingReadyRows,
  aeInboxItems,
  aeKeptRows,
  aeOwnRowsOnYou,
} from "@/lib/aeWaitingInbox";
import { AeFixConflicts } from "@/components/aeProgress/AeFixConflicts";
import { AeCompactButton } from "@/components/aeRail/AeCompactButton";
import { AE_ADMIN_CENTER_PATH } from "@/lib/aePrDeploy";
import type { AeReceiptTone } from "@/lib/aePrReceipt";
import { aeCiText, aePrConflicts } from "@/lib/aePrs";
import { aeSwitchSummary } from "@/lib/aeClaudeAccount";
import { aeSwitchOrAsk } from "@/lib/aeSwitchFamily";
import { aeJumpToQuestion } from "@/lib/aeJumpToCard";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import type { AeTablerIconNode } from "@/lib/aeTablerIconData";
import { Link, useNavigate } from "@/lib/routing";
import { cn } from "@/lib/utils";
import { useForkDialog } from "@/shell/ForkDialogContext";

const GREEN = "text-emerald-600 dark:text-emerald-400";
const AMBER = "text-amber-600 dark:text-amber-400";
const RED = "text-red-600 dark:text-red-400";
const BLUE = "text-blue-600 dark:text-blue-400";
const MUTED = "text-muted-foreground";

/** A waiting line's icon in its receipt's tone (only these four reach the dock). */
const WAITING_TONE: Partial<Record<AeReceiptTone, string>> = {
  amber: AMBER,
  red: RED,
  blue: BLUE,
  gray: MUTED,
};

const KIND_STYLE: Record<AeDockKind, { icon: AeTablerIconNode; tone: string; tint: string }> = {
  question: { icon: AE_ICON_HELP_CIRCLE, tone: AMBER, tint: "bg-amber-500/15" },
  childPrompt: { icon: AE_ICON_HELP_CIRCLE, tone: AMBER, tint: "bg-amber-500/15" },
  limit: { icon: AE_ICON_GAUGE, tone: RED, tint: "bg-red-500/15" },
  context: { icon: AE_ICON_GAUGE, tone: AMBER, tint: "bg-amber-500/15" },
  merge: { icon: AE_ICON_PR_OPEN, tone: GREEN, tint: "bg-emerald-500/15" },
  draft: { icon: AE_ICON_PR_DRAFT, tone: MUTED, tint: "bg-muted" },
  waiting: { icon: AE_ICON_PR_OPEN, tone: AMBER, tint: "bg-amber-500/15" },
  deploy: { icon: AE_ICON_ROCKET, tone: MERGED_TEXT, tint: "bg-purple-500/15" },
};

const ACTION = "h-6 shrink-0 px-2 text-xs";
const TRAY_HEADING = "text-[11.5px] tracking-wider text-muted-foreground uppercase";

/** What the limit item's buttons do; ChatPage supplies the model menu opener. */
export interface AeLimitActions {
  onSwitchModel?: () => void;
  /** Moves this chat to the login in place (it restarts and resumes). */
  onSwitchAccount?: (account: string, label: string) => void;
  /** Copies this chat to another login (the fork dialog). */
  onCopyAccount?: () => void;
  /** A switch is running. */
  switching?: boolean;
}

/** Scroll the feed to the pending question's card, and hold it there while rows settle. */
const jumpTo = aeJumpToQuestion;

function ItemIcon({ item }: { item: AeDockItem }) {
  const live = item.kind === "deploy" && item.deploy.state === "live";
  const style = KIND_STYLE[item.kind];
  const tone = live
    ? GREEN
    : item.kind === "waiting"
      ? (WAITING_TONE[item.receipt.tone] ?? style.tone)
      : style.tone;
  const icon = (
    <AeTablerSvg
      node={live ? AE_ICON_CHECK : style.icon}
      className={cn("size-3.5 shrink-0", tone)}
    />
  );
  if (item.kind !== "limit") return icon;
  return (
    <AeLimitHoverCard gate={item.gate} windows={item.windows}>
      {icon}
    </AeLimitHoverCard>
  );
}

/** The words after the icon: the question, the limit, or the number and its state. */
function ItemBody({
  item,
  now,
  expanded,
  wrap = false,
}: {
  item: AeDockItem;
  now: number;
  expanded: boolean;
  /** A pull request's title wraps onto two lines (its merge confirm is open under it). */
  wrap?: boolean;
}) {
  if (item.kind === "limit") {
    const text = aeLimitGateText(item.gate, now);
    return (
      <>
        <span
          className={cn("min-w-0 truncate", !expanded && "hidden md:inline")}
          title={text}
          data-ae-lead-text=""
        >
          {text}
        </span>
        {!expanded && (
          <span className="shrink-0 font-semibold whitespace-nowrap md:hidden" title={text}>
            {aeLimitGateShort(item.gate)}
          </span>
        )}
      </>
    );
  }
  if (item.kind === "context") {
    const text = aeCompactText(item.tokens);
    return (
      <>
        <span
          className={cn("min-w-0 truncate", !expanded && "hidden md:inline")}
          title={text}
          data-ae-lead-text=""
          data-testid="ae-dock-context-text"
        >
          {text}
        </span>
        {!expanded && (
          <span className="min-w-0 truncate font-semibold whitespace-nowrap md:hidden" title={text}>
            {aeCompactTokens(item.tokens)} tokens
          </span>
        )}
      </>
    );
  }
  if (item.kind === "question") {
    return (
      <span className="min-w-0 truncate" title={item.text} data-ae-lead-text="">
        {item.text}
      </span>
    );
  }
  if (item.kind === "childPrompt") {
    const text = aeDockChildPromptText(item);
    return (
      <span className="min-w-0 truncate" title={text} data-ae-lead-text="">
        {text}
      </span>
    );
  }
  const conflicts = (item.kind === "draft" || item.kind === "waiting") && aePrConflicts(item.card);
  const detail = conflicts
    ? item.card.title
    : item.kind === "deploy"
      ? aeDeployText(item, now)
      : item.kind === "waiting"
        ? expanded
          ? `${item.card.title} · ${aeWaitingText(item)}`
          : aeWaitingText(item)
        : expanded
          ? `${item.card.title} · ${item.kind === "draft" ? "draft · " : ""}${aeCiText(item.card.ci)}`
          : item.kind === "merge"
            ? aeMergeText(item)
            : aeDraftText(item);
  return (
    <>
      {/* The chat links' preview on hover; no title, which would show over it. */}
      <AePrLinkHoverCard href={item.url} side="top">
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 font-semibold hover:underline"
          aria-label={`Open ${item.repo} #${item.number} on GitHub`}
          data-testid="ae-dock-pr-link"
        >
          #{item.number}
        </a>
      </AePrLinkHoverCard>
      {conflicts && (
        <span className={cn("shrink-0 whitespace-nowrap", RED)} data-testid="ae-dock-conflicts">
          conflicts
        </span>
      )}
      <span
        className={cn(
          // The title gives way first: a button that lost a hair of its width would drop its time.
          "min-w-0 shrink-[9999999] text-muted-foreground",
          wrap ? "line-clamp-2 wrap-anywhere" : "truncate",
        )}
        title={wrap ? undefined : detail}
        data-ae-lead-text=""
      >
        {detail}
      </span>
    </>
  );
}

function DismissButton({
  label,
  onClick,
  className = "flex",
}: {
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cn(
        "size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
      aria-label={label}
      title={label}
      onClick={onClick}
      data-testid="ae-dock-dismiss"
    >
      <AeTablerSvg node={AE_ICON_X} className="size-3.5" />
    </button>
  );
}

/**
 * Icon and label from md up, the icon alone on a phone. The short label in the
 * strip and the list alike: the list's full labels ("Copy to another login")
 * pushed its row wider than the tray and drew a sideways scrollbar. The full
 * words stay in the aria-label and the tooltip.
 */
/** Its own component so only a shown limit item needs a router (composer tests render without one). */
function NewChatButton({ inList }: { inList: boolean }) {
  const navigate = useNavigate();
  return (
    <LimitButton
      icon={AE_ICON_MESSAGE_PLUS}
      label="New chat"
      short="New chat"
      inList={inList}
      hideOnPhone={!inList}
      onClick={() => navigate("/")}
      testId="ae-dock-limit-new"
    />
  );
}

const LimitButton = forwardRef<
  HTMLButtonElement,
  {
    icon: AeTablerIconNode;
    label: string;
    short: string;
    inList: boolean;
    /** A phone strip is too narrow for it: it would spill over the badges. The list keeps it. */
    hideOnPhone?: boolean;
    onClick?: () => void;
    testId: string;
    title?: string;
    disabled?: boolean;
  }
>(function LimitButton({ icon, label, short, hideOnPhone, onClick, testId, title, ...rest }, ref) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="outline"
      className={cn(ACTION, "w-6 px-0 md:w-auto md:px-2", hideOnPhone && "hidden md:inline-flex")}
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      data-testid={testId}
      {...rest}
    >
      <AeTablerSvg node={icon} className="size-3" />
      <span className="hidden md:inline">{short}</span>
    </Button>
  );
});

/** Switch this chat's login in place: one button for one other login, else a menu of them. */
function SwitchAccountButton({
  item,
  limitActions,
  inList,
}: {
  item: AeDockLimit;
  limitActions: AeLimitActions;
  inList: boolean;
}) {
  const { accountChoices } = item;
  const switchTo = limitActions.onSwitchAccount;
  if (!switchTo || accountChoices.length === 0) return null;
  const common = {
    icon: AE_ICON_ARROWS_EXCHANGE,
    label: "Switch account",
    short: "Account",
    inList,
    testId: "ae-dock-limit-account",
    disabled: limitActions.switching,
  };
  if (accountChoices.length === 1) {
    const [only] = accountChoices;
    return (
      <LimitButton
        {...common}
        title={`Restart this chat on ${only.label} and resume it. The next reply re-reads the conversation (extra tokens).`}
        onClick={() => switchTo(only.account, only.label)}
      />
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <LimitButton
          {...common}
          title="Restart this chat on another login and resume it. The next reply re-reads the conversation (extra tokens)."
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-testid="ae-dock-limit-account-menu">
        {accountChoices.map((choice) => (
          <DropdownMenuItem
            key={choice.account}
            onSelect={() => switchTo(choice.account, choice.label)}
            data-testid={`ae-dock-limit-account-${choice.account || "default"}`}
          >
            {choice.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ItemActions({
  item,
  confirming,
  onMerge,
  mergeControls,
  onDismiss,
  onOpenTray,
  limitActions,
  inList,
}: {
  item: AeDockItem;
  confirming: boolean;
  onMerge: (opener: HTMLElement) => void;
  /** The confirm tray's id, while this Merge button's confirm is in it. */
  mergeControls?: string;
  onDismiss: () => void;
  /** Opens the tray at this item's kind. */
  onOpenTray: () => void;
  limitActions: AeLimitActions;
  /** A line of the opened list, not the strip. */
  inList: boolean;
}) {
  switch (item.kind) {
    case "limit":
      return (
        <>
          {limitActions.onSwitchModel && (
            <LimitButton
              icon={AE_ICON_SPARKLES}
              label="Switch model"
              short="Model"
              inList={inList}
              onClick={limitActions.onSwitchModel}
              testId="ae-dock-limit-model"
            />
          )}
          {item.canSwitchAccount && (
            <SwitchAccountButton item={item} limitActions={limitActions} inList={inList} />
          )}
          {item.canCopyAccount && limitActions.onCopyAccount && (
            <LimitButton
              icon={AE_ICON_USER_SHARE}
              label="Copy to another login"
              short="Copy"
              inList={inList}
              title="Fork this chat, history included, onto another login. This chat stays where it is."
              onClick={limitActions.onCopyAccount}
              testId="ae-dock-limit-copy"
            />
          )}
          <NewChatButton inList={inList} />
          {/* A phone strip has no room for it; the opened list has. */}
          <DismissButton
            label="Dismiss until this limit resets"
            onClick={onDismiss}
            className={inList ? "flex" : "hidden md:flex"}
          />
        </>
      );
    case "context":
      return (
        <>
          <AeCompactButton sessionId={item.sessionId} testId="ae-dock-compact" />
          <NotNowButton sessionId={item.sessionId} inList={inList} />
        </>
      );
    case "question":
      return (
        <Button
          type="button"
          variant="outline"
          className={ACTION}
          onClick={() => jumpTo(item.anchor)}
          data-testid="ae-dock-jump"
        >
          Jump to it
          <AeTablerSvg node={AE_ICON_ARROW_DOWN} className="size-3" />
        </Button>
      );
    case "childPrompt":
      // The answer is the real card in the tray; the strip has no room for its buttons.
      return (
        <Button
          type="button"
          variant="outline"
          className={ACTION}
          onClick={onOpenTray}
          data-testid="ae-dock-child-answer"
        >
          Answer
        </Button>
      );
    case "merge":
      return (
        <Button
          type="button"
          // Pressed on the strip, its confirm in the tray above.
          className={cn(ACTION, confirming && !inList && "ring-2 ring-brand-accent ring-inset")}
          aria-expanded={confirming}
          aria-controls={mergeControls}
          disabled={!item.card.merge.allowed}
          onClick={(event) => onMerge(event.currentTarget)}
          title={`Merge #${item.number}`}
          data-testid="ae-dock-merge"
        >
          <AeTablerSvg node={AE_ICON_MERGE} className="size-3" />
          Merge
        </Button>
      );
    case "draft":
      return aePrConflicts(item.card) ? (
        <DockFix url={item.url} fallback={item.working ? null : <MarkReadyButton item={item} />} />
      ) : (
        <MarkReadyButton item={item} />
      );
    case "waiting":
      if (aePrConflicts(item.card)) return <DockFix url={item.url} fallback={null} />;
      // The one thing a waiting pull request can take from here; the rest waits on checks or people.
      return item.card.update_branch?.allowed ? <UpdateBranchButton item={item} /> : null;
    case "deploy":
      return (
        <>
          {item.deploy.state === "waiting" && (
            <Button variant="outline" className={ACTION} asChild>
              <Link to={AE_ADMIN_CENTER_PATH} title="Deploy hold in the Admin Center">
                Admin Center
              </Link>
            </Button>
          )}
          <DismissButton label={`Dismiss #${item.number}`} onClick={onDismiss} />
        </>
      );
  }
}

/** The Compact card's Not now: snoozes the suggestion until the context grew another 100k. */
function NotNowButton({ sessionId, inList }: { sessionId: string; inList: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      // The phone strip has no room for it beside Compact; the opened list keeps it.
      className={cn(ACTION, !inList && "hidden md:inline-flex")}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        postAeHandoffSnooze(sessionId)
          .catch((reason: unknown) => {
            if (aeSnoozeFailureIsQuiet(reason)) return;
            showToast(
              `Could not snooze this chat: ${reason instanceof Error ? reason.message : String(reason)}`,
            );
          })
          .finally(() => setBusy(false));
      }}
      data-testid="ae-dock-context-later"
    >
      Not now
    </Button>
  );
}

/** The card's "Mark ready for review"; marking ready never merges, so no confirm step. */
function MarkReadyButton({ item }: { item: AeDockDraft }) {
  const ready = useAeMarkReady(item.card);
  const failed = ready.isError
    ? `Could not mark #${item.number} ready: ${ready.error.message}`
    : null;
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(ACTION, failed && RED)}
      disabled={ready.busy || !item.card.head_sha}
      onClick={() => ready.mutate()}
      title={failed ?? `Mark #${item.number} ready for review`}
      aria-label={failed ?? `Mark #${item.number} ready for review`}
      data-testid="ae-dock-ready"
    >
      {/* A phone shows no title, so a failure changes the label too. */}
      {ready.busy ? "Marking…" : failed ? "Failed, retry" : "Mark ready"}
    </Button>
  );
}

/**
 * Fix conflicts on a pull request row, from the moment it conflicts and with its chat busy or
 * not: the waiting list names it, for a branch a chat may push to (no fork, ours).
 */
function DockFix({ url, fallback }: { url: string; fallback: ReactElement | null }) {
  const conflict = aeConflictItemFor(useAeWaitingShown(), url);
  if (!conflict?.can_fix || !conflict.session_id) return fallback;
  return (
    <AeFixConflicts
      sessionId={conflict.session_id}
      prUrl={url}
      sentAt={conflict.fix_sent_at}
      fixing={Boolean(conflict.fixing)}
      sentTo={conflict.fix_sent_to}
      sentToTitle={conflict.fix_sent_to_title}
      nowMs={Date.now()}
      small
    />
  );
}

/** The card's Update branch: merges the base into the head, so no confirm step either. */
function UpdateBranchButton({ item }: { item: AeDockWaiting }) {
  const update = useAeUpdateBranch(item.card);
  const failed = update.isError
    ? `Could not update #${item.number}: ${update.error.message}`
    : null;
  const label = failed ?? `Merge ${item.card.base_ref ?? "the base"} into #${item.number}'s branch`;
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(ACTION, failed && RED)}
      disabled={update.waiting || !item.card.head_sha}
      onClick={() => update.mutate()}
      title={label}
      aria-label={label}
      data-testid="ae-dock-update"
    >
      {update.waiting ? "Updating…" : failed ? "Failed, retry" : "Update branch"}
    </Button>
  );
}

/** The PR card's own confirm step (method choice, then Confirm), inside the dock. */
function DockConfirm({
  item,
  sessionId,
  alone,
  onDone,
}: {
  item: Extract<AeDockItem, { kind: "merge" }>;
  /** Its own tray: the strip above cuts the title, so the card shows it in full. */
  alone: boolean;
  sessionId?: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const updateKey = ["ae-pr-branch-update", item.repo, item.number] as const;
  const updating = useIsMutating({ mutationKey: updateKey }) > 0;
  // A stale entry (head already moved, no card mounted to clear it) must not block Confirm.
  const updateWaiting =
    updating ||
    aeBranchUpdatePending(
      queryClient.getQueryData<AeBranchUpdate>(updateKey),
      item.card.head_sha,
      Date.now(),
    );
  return (
    <div
      // The merge card takes the card background every other card and pop-up has.
      className="@container/aepr mb-2 rounded-xl border border-border bg-background px-3 py-2.5 [&>[role=group]]:border-t-0 [&>[role=group]]:pt-0"
      data-testid="ae-dock-confirm"
    >
      {/* Its own tray, under a strip that cuts the title: the title in full, two lines at most. */}
      {alone && (
        <p
          className="mb-1 line-clamp-2 text-[13px] wrap-anywhere text-muted-foreground"
          data-testid="ae-dock-confirm-title"
        >
          <b className="font-semibold text-foreground">#{item.number}</b> {item.card.title}
        </p>
      )}
      <ConfirmMerge
        card={item.card}
        updateWaiting={updateWaiting}
        sessionId={sessionId}
        onCancel={onDone}
        onMerged={onDone}
        onRefused={(error, shown) => aeShowMergeRefused(error, shown, item.number)}
      />
    </div>
  );
}

const Caret = forwardRef<
  HTMLButtonElement,
  {
    open: boolean;
    total: number;
    controls?: string;
    testId?: string;
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  }
>(function Caret({ open, total, controls, testId = "ae-dock-caret", onClick }, ref) {
  // No total: the tray holds only the progress timeline.
  const label = open
    ? total
      ? "Collapse the waiting list"
      : "Collapse the progress timeline"
    : total
      ? `Show all ${total} waiting`
      : "Show the progress timeline";
  return (
    <button
      ref={ref}
      type="button"
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      onClick={onClick}
      data-testid={testId}
    >
      <AeTablerSvg node={open ? AE_ICON_CHEVRON_DOWN : AE_ICON_CHEVRON_UP} className="size-4" />
    </button>
  );
});

/**
 * Short of width, the badges drop to icon and count before the lead's text
 * truncates; they get their labels back once the lead has room for them.
 */
function useAeBadgeCompaction(
  leadRef: RefObject<HTMLDivElement | null>,
  badgesRef: RefObject<HTMLDivElement | null>,
  compact: boolean,
  setCompact: (compact: boolean) => void,
  layoutKey: string,
) {
  const fullWidth = useRef(0);
  // A different lead or badge set starts again from full labels; this runs
  // before paint, so the measure below re-compacts without a visible flip.
  useLayoutEffect(() => {
    setCompact(false);
  }, [layoutKey, setCompact]);
  useLayoutEffect(() => {
    const lead = leadRef.current;
    if (!lead) return;
    const measure = () => {
      const text = lead.querySelector<HTMLElement>("[data-ae-lead-text]");
      const badges = badgesRef.current;
      const truncated = Boolean(text && text.scrollWidth > text.clientWidth + 1);
      if (!compact) {
        if (badges && truncated) {
          fullWidth.current = badges.offsetWidth;
          setCompact(true);
        }
        return;
      }
      const saved = badges ? fullWidth.current - badges.offsetWidth : 0;
      const used = [...lead.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0);
      if (!badges || (!truncated && lead.clientWidth - used > saved + 8)) setCompact(false);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(lead);
    // The lead's text changes without a resize ("merged 4m ago").
    const textObserver = new MutationObserver(measure);
    textObserver.observe(lead, { characterData: true, childList: true, subtree: true });
    return () => {
      observer.disconnect();
      textObserver.disconnect();
    };
  }, [leadRef, badgesRef, compact, setCompact, layoutKey]);
}

/**
 * The timeline tray also stops short of the viewport's top. The
 * cap is written to the element, so it holds before the scroll to the timeline.
 */
function useAeTrayCap(ref: RefObject<HTMLDivElement | null>, open: boolean, phone = false) {
  useLayoutEffect(() => {
    const scroller = ref.current;
    const tray = scroller?.parentElement;
    if (!open || !scroller || !tray) return;
    const measure = () => {
      const box = tray.getBoundingClientRect();
      // The tray sits on the bar, so its bottom is the bar's top. Its own
      // padding and border take room above the scroll area.
      const chrome = scroller.getBoundingClientRect().top - box.top;
      // As tall as its content, capped at a share of the window (the chat stays in view).
      // The chat header floats over the column's top, so the tray stops below it.
      const header = (aeChatColumn(tray) ?? document).querySelector(".chat-header");
      const top = header ? header.getBoundingClientRect().bottom : 0;
      const cap = aeTrayMaxHeight(window.innerHeight, box.bottom, chrome, aeTrayShare(phone), top);
      scroller.style.maxHeight = cap === null ? "" : `${cap}px`;
    };
    measure();
    window.addEventListener("resize", measure);
    // A phone keyboard moves the bar with no window resize (iOS sizes the shell from
    // the visual viewport), so its resize and scroll re-measure too.
    const visual = window.visualViewport;
    visual?.addEventListener("resize", measure);
    visual?.addEventListener("scroll", measure);
    // The bar moves up when it gains its second row or the message box grows.
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      const bar = tray.offsetParent;
      // The composer card is the bar's neighbour, so look from their shared parents.
      let composer: Element | null = null;
      for (let up = bar?.parentElement; up && !composer; up = up.parentElement) {
        composer = up.querySelector("[data-composer-card]");
      }
      // The bar also moves, unresized, when its form or the chat column changes height.
      const column = aeChatColumn(tray) ?? document.documentElement;
      for (const el of [bar, composer, tray.closest("form"), column]) if (el) observer.observe(el);
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      visual?.removeEventListener("resize", measure);
      visual?.removeEventListener("scroll", measure);
      scroller.style.maxHeight = "";
    };
  }, [ref, open, phone]);
}

/** Nothing outside a query client (isolated composer tests render without one). */
// The dock sits inside the composer's form, and the shared cards in its tray leave their
// buttons untyped. Cancel only the form's default action; each button's own handler runs.
function keepClickInDock(event: MouseEvent<HTMLElement>) {
  const control = (event.target as Element).closest("button, input");
  const type = (control as HTMLButtonElement | HTMLInputElement | null)?.type;
  if (type === "submit" || type === "image") event.preventDefault();
}

/** Enter in a field would press the form's first submit button, a card's Approve or Reject. */
function keepEnterInDock(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
}

export function AeActionDock({
  sessionId,
  onSwitchModel,
}: {
  sessionId?: string;
  /** Opens the composer's model menu (the limit item's Switch model). */
  onSwitchModel?: () => void;
}) {
  return useContext(QueryClientContext) ? (
    <Dock sessionId={sessionId} onSwitchModel={onSwitchModel} />
  ) : null;
}

function Dock({ sessionId, onSwitchModel }: { sessionId?: string; onSwitchModel?: () => void }) {
  const forkDialog = useForkDialog();
  const switchAccount = useAeSwitchClaudeAccount(sessionId);
  const queryClient = useQueryClient();
  const limitActions: AeLimitActions = {
    onSwitchModel,
    onSwitchAccount: (account, label) =>
      aeSwitchOrAsk(queryClient, { sessionId: sessionId ?? "", account, label }, () =>
        switchAccount.mutate(
          { account },
          {
            onSuccess: (answer) => showToast(aeSwitchSummary(label, answer)),
            onError: (failure) => showToast(failure.message),
          },
        ),
      ),
    switching: switchAccount.isPending,
    // A full clone of this session, history included; the dialog's account row picks the login.
    onCopyAccount: forkDialog ? () => forkDialog.openForkDialog() : undefined,
  };
  const questionsOnScreen = useAeQuestionsOnScreen();
  const { items, dismiss } = useAeActionDockItems(sessionId, questionsOnScreen);
  // This chat's pop-ups, on screen or not: the track's paused pill and the tray's band.
  const popups = useAeChatPopups(sessionId);
  // Always starts closed: an open tray left over from an earlier visit would
  // cover the newest lines of the chat.
  // One tray at a time: the timeline, the dock's list, or only a merge confirm
  // opened from the strip.
  const [openTray, setOpenTray] = useState<"timeline" | "list" | "confirm" | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<AeDockKind | null>(null);
  const [scrollChild, setScrollChild] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLButtonElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);
  const trayId = useId();
  // What opened the tray: Escape hands focus back to it.
  const openerRef = useRef<HTMLElement | null>(null);
  const { data: view } = useAeProgress(sessionId ?? null);
  useAeClosedCards(sessionId ?? null);
  const progress = aeProgressShows(view) ? view : null;
  // This chat's open questions, from the list the sidebar already polls: they open the tray
  // first, and with no record they alone make the track and the tray.
  const waitingList = useAeWaitingList().data;
  const waiting = waitingList?.items;
  // Other chats' waits show only in the master chat; every other chat lists its own and those
  // of the family chats it started.
  const masterId = useAeMasterChatIdIfCached();
  const isMaster = Boolean(sessionId) && sessionId === masterId;
  const family = useAeFamilyChildIds(isMaster ? null : sessionId, waiting);
  // A card held after the list dropped it (answered elsewhere under a typed reply) keeps the
  // pane, and the tray, open on it until Dismiss.
  const hold = useAeCardHold(sessionId);
  const questions = aeChatQuestions(waiting, sessionId, family, hold?.item.id);
  // The questions of the handoff chats it opened: a band and a grey pill of their own, never in
  // this chat's counts. The master chat already lists every chat's.
  const opened = useAeOpenedChatIds(isMaster ? null : sessionId, waiting);
  const handed = aeHandedOffItems(waiting, sessionId, opened);
  const handedHold = useAeCardHold(sessionId && aeHandedOffHoldKey(sessionId));
  const showHanded = handed.cards.length + handed.prompts.length > 0 || handedHold !== null;
  const inbox = aeInboxItems(waiting, progress, sessionId, family, waitingList?.queued);
  const hasCards = progress !== null || questions.length > 0 || hold !== null;
  // This chat's own and its family's rows make a pane too, and count (aeOwnRowsOnYou: with a plan
  // the server's count above already holds this chat's own plan steps).
  // The master chat reaches these through the Your move pill with the rest.
  const rowsOnYou = aeOwnRowsOnYou(inbox, sessionId, family, {
    plan: Boolean(progress?.plan),
    master: isMaster,
  });
  // A chat paused on a pop-up gets the track and tray with no cards: its band and paused pill.
  // So does a press held through GitHub's limit: its Take it back must stay in reach.
  // In the master chat the Your move pill opens the same list, while it has other rows.
  const keptPresses = aeKeptRows(waiting, sessionId, family, isMaster).length;
  const keptPane = keptPresses > 0 && !(isMaster && inbox.length > 0);
  // A chat with no plan has no timeline to hold a quiet look card's line, so the bar names it.
  const readyLater = progress ? 0 : aeGettingReadyRows(waiting, sessionId).length;
  const pane =
    hasCards ||
    rowsOnYou > 0 ||
    popups.length > 0 ||
    showHanded ||
    keptPane ||
    (readyLater > 0 && !(isMaster && inbox.length > 0));
  // The server's one count for this chat and its family: every surface shows the same number.
  // Its pop-ups show as paused, the rest as on you: two parts of that one count.
  const { paused, onYou } = aeOnYouParts(
    waitingList,
    sessionId,
    family,
    progress?.plan?.onYou ?? 0,
    popups.length,
  );
  // The first thing on the owner, named on the track when no finish can be told. A merge with
  // the owner's yes in is not on them: it merges on its own. Nor is one that is not ready yet, or
  // a conflict that is still its chat's to fix.
  const firstOwn = aeWaitingOrder(waiting ?? []).find(
    (i) => aeWaitsOnOwner(i) && aeWaitingIsOwn(i, sessionId, family),
  );
  // The owner's acts the server holds for this chat and its helpers until they are free, and
  // apart from them the answers to the band's cards; one line shows both.
  const ownQueued = useMemo(
    () => (waitingList?.queued ?? []).filter((i) => aeWaitingIsOwn(i, sessionId, family)),
    [waitingList, sessionId, family],
  );
  const handedQueued = aeHandedOffQueued(waitingList?.queued, sessionId, opened);
  const queuedActs = [...ownQueued, ...handedQueued];
  const firstWait = firstOwn
    ? aeWaitWord(firstOwn.id.startsWith("prstep:") ? "merge" : firstOwn.kind)
    : null;
  // A master chat with nothing of its own shows just a "Your move · N" pill for every chat's
  // waits, which opens the same tray at the inbox; no strip.
  const othersWaiting = !pane && isMaster ? inbox.length : 0;
  const sheet = pane || othersWaiting > 0;
  // One clock for the progress button, its label and the timeline.
  const nowMs = useAeProgressNow();
  const [tray, setTray] = useState<HTMLDivElement | null>(null);
  useAeDockLift(tray);
  const leadRef = useRef<HTMLDivElement>(null);
  const badgesRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // The rail's Answer button opens the tray at the line it names.
  useAeDockReveal((kind, childId) => {
    openerRef.current = null;
    setConfirming(null);
    setOpenTray("list");
    setScrollTo(kind);
    setScrollChild(childId ?? null);
  });
  const now = Date.now();
  const summary = aeDockSummary(items);
  const timelineOpen = openTray === "timeline" && sheet;
  // A phone's viewport, never a split pane: each pane is a frame that can be narrower
  // than the phone breakpoint on a desktop, and keeps the desktop tray's cap.
  const phone = useIsMobileViewport() && !isAeSplitPane();
  // "confirm": opened by Merge on the strip. With the track the tray holds only
  // that confirm; without one it is the list, the confirm in its line.
  const confirmOnly = openTray === "confirm" && pane;
  // While the strip's confirm is up, the row keeps showing the item it confirms.
  const confirmItem = confirmOnly ? items.find((item) => item.key === confirming) : undefined;
  // Off the render where the confirmed item is gone, so no empty tray paints.
  const dockOpen =
    summary !== null &&
    (confirmOnly ? confirmItem !== undefined : openTray === "list" || openTray === "confirm");
  const open = timelineOpen || dockOpen;
  const listOpen = dockOpen && !confirmOnly;
  // Before paint, so the capped height holds from the first frame.
  useAeTrayCap(scrollerRef, timelineOpen, phone);
  useLayoutEffect(() => {
    const scroller = listRef.current;
    if (!dockOpen || !scrollTo || !scroller) return;
    const lines = scroller.querySelectorAll<HTMLElement>(`[data-kind="${scrollTo}"]`);
    // A reveal naming a child goes to that child's line, else to the first of the kind.
    const target =
      (scrollChild && [...lines].find((el) => el.dataset.child === scrollChild)) || lines[0];
    if (target) scroller.scrollTop = target.offsetTop;
    setScrollTo(null);
    setScrollChild(null);
  }, [dockOpen, scrollTo, scrollChild]);
  // Escape closes the tray, and abandons a confirm in it.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Focus inside the tray would be lost with it.
      if (tray?.contains(document.activeElement)) {
        const opener = openerRef.current;
        // A strip button leaves the page when the list opens.
        (opener?.isConnected ? opener : (trackRef.current ?? caretRef.current))?.focus();
      }
      setConfirming(null);
      setOpenTray(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, tray]);
  // An open confirm scrolls into view inside the (taller) list, so Confirm is reachable.
  useLayoutEffect(() => {
    if (!open || !confirming) return;
    listRef.current
      ?.querySelector<HTMLElement>('[data-testid="ae-dock-confirm"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, confirming]);

  const confirmOpen = items.some((item) => item.key === confirming);
  // A child's prompt carries a whole card, so the opened list gets up to half the screen too.
  const tallList = confirmOpen || items.some((item) => item.kind === "childPrompt");
  // The item being confirmed went away (merged elsewhere, or its card came on
  // screen): drop the confirm, and the tray if it was opened only for it.
  useEffect(() => {
    if (confirming && !confirmOpen) {
      setConfirming(null);
      setOpenTray((was) => (was === "confirm" ? null : was));
    } else if (confirmOnly && !confirming) {
      // A record arrived over a list whose confirm was folded: nothing to show alone.
      setOpenTray(null);
    }
  }, [confirming, confirmOpen, confirmOnly]);
  // With nothing left to list, a later item must not reopen the tray by itself.
  const listEmptied = pane && summary === null;
  useEffect(() => {
    // openTray too: a reveal can ask for the list while it is already empty.
    if (listEmptied && openTray && openTray !== "timeline") setOpenTray(null);
  }, [listEmptied, openTray]);
  // The owner's open cards, pop-ups and every row of theirs the tray lists, own plan steps
  // included, plus an act still on its way (a refused one comes back). When the last one goes
  // in this chat (answered, dismissed, or cleared in another tab) the tray closes, the timeline
  // included; one opened with none stays, and so does one the dock carries to another chat.
  const ownRows = isMaster ? 0 : inbox.filter((i) => aeWaitingIsOwn(i, sessionId, family)).length;
  const sending = ownQueued.filter((i) => aeActInFlight(i.id)).length;
  const openOwn = questions.length + ownRows + popups.length + sending;
  // A handoff chat's question can also be answered in that chat, which is no reason to close a
  // timeline being read here. So the band's last card closes the tray only when answered in it.
  const answeredInBand = useRef(new Set<string>());
  const handedLive = [...handed.cards, ...handed.prompts].map((i) => i.id).join(" ");
  const handedSending = handedQueued
    .filter((i) => aeActInFlight(i.id))
    .map((i) => i.id)
    .join(" ");
  const openBefore = useRef({ sessionId, own: openOwn, live: handedLive, sending: handedSending });
  useEffect(() => {
    const before = openBefore.current;
    openBefore.current = { sessionId, own: openOwn, live: handedLive, sending: handedSending };
    const answered = answeredInBand.current;
    if (before.sessionId !== sessionId) {
      answered.clear();
      return;
    }
    // A card that came back (its answer refused or taken back) is open again.
    const was = before.live.split(" ");
    for (const id of handedLive.split(" ")) if (!was.includes(id)) answered.delete(id);
    if (openOwn > 0 || handedLive || handedSending || hold !== null || handedHold !== null) return;
    const last = `${before.live} ${before.sending}`.trim();
    const answeredLast = last !== "" && last.split(" ").every((id) => answered.has(id));
    if (before.own > 0 || answeredLast) setOpenTray(null);
  }, [sessionId, openOwn, handedLive, handedSending, hold, handedHold]);
  // A timeline left open must not come back by itself with a later record or question.
  useEffect(() => {
    if (!sheet) setOpenTray((was) => (was === "timeline" ? null : was));
  }, [sheet]);
  useAeBadgeCompaction(
    leadRef,
    badgesRef,
    compact,
    setCompact,
    summary
      ? `${listOpen}|${summary.lead.key}|${summary.badges.map((b) => b.label).join("|")}`
      : "",
  );
  if (!summary && !sheet && queuedActs.length === 0) return null;
  const toggle = (
    next: "timeline" | "list" | null,
    opener: HTMLElement | null = null,
    kind: AeDockKind | null = null,
  ) => {
    openerRef.current = opener;
    setConfirming(null);
    setOpenTray(next);
    setScrollTo(kind);
  };
  const confirmFor = (item: AeDockItem) =>
    item.kind === "merge" && confirming === item.key ? (
      <DockConfirm
        item={item}
        sessionId={sessionId}
        alone={!listOpen}
        onDone={() => {
          setConfirming(null);
          // Opened only for the confirm: back to the strip.
          setOpenTray((was) => (was === "confirm" ? null : was));
        }}
      />
    ) : null;
  const actions = (item: AeDockItem, inList: boolean) => (
    <ItemActions
      item={item}
      inList={inList}
      confirming={confirming === item.key}
      mergeControls={
        !inList && confirmOnly && dockOpen && confirming === item.key ? trayId : undefined
      }
      onMerge={(opener) => {
        if (listOpen) {
          setConfirming((key) => (key === item.key ? null : item.key));
          return;
        }
        // The strip has no room for the confirm step: it opens in the tray (see
        // confirmOnly above), and a second press closes it.
        openerRef.current = opener;
        const closing = dockOpen && confirming === item.key;
        setOpenTray(closing ? null : "confirm");
        setConfirming(closing ? null : item.key);
      }}
      onDismiss={() => dismiss(item.anchor)}
      onOpenTray={() => toggle("list", null, item.kind)}
      limitActions={limitActions}
    />
  );
  const lead = confirmItem ?? summary?.lead;
  const liveNotice = lead?.kind === "deploy" && lead.deploy.state === "live";
  const total = summary?.total ?? 0;
  // Rendered inside the composer's workspace bar: `contents`, so each part is
  // one of the bar's own flex items (progress first, the caret last, after the
  // bar's right cluster). The row of what waits sits along the bar's bottom
  // (the bar grows for it), and the tray opens above the bar.
  return (
    <div
      data-testid="ae-action-dock"
      // The workspace chips drop to icons while the dock shares the bar.
      data-ae-dock-items=""
      data-ae-dock-open={open ? "" : undefined}
      role="region"
      aria-label={`Action dock: ${total ? aeDockCountText(total) : "progress"}`}
      className="contents text-xs"
      onClick={keepClickInDock}
      onKeyDown={keepEnterInDock}
    >
      {pane && (
        <AeProgressTrack
          ref={trackRef}
          view={progress}
          nowMs={nowMs}
          onYou={onYou}
          paused={paused}
          wait={firstWait}
          handed={handed.count}
          kept={keptPresses}
          readyLater={readyLater}
          open={timelineOpen}
          controls={timelineOpen ? trayId : undefined}
          onClick={() => toggle(timelineOpen ? null : "timeline", trackRef.current)}
        />
      )}
      {/* With a track the line lives in the tray; while it is closed, a short one keeps Undo here. */}
      {pane && !open && <AeQueuedAnswers queued={queuedActs} inBar short />}
      {!pane && <AeQueuedAnswers queued={queuedActs} inBar />}
      {!pane && othersWaiting > 0 && (
        <AeYourMovePill
          ref={trackRef}
          count={othersWaiting}
          open={timelineOpen}
          controls={timelineOpen ? trayId : undefined}
          onClick={() => toggle(timelineOpen ? null : "timeline", trackRef.current)}
        />
      )}
      {summary && lead && (
        <div
          data-ae-dock-row=""
          data-testid="ae-dock-row"
          className={cn(
            "absolute inset-x-0 flex h-7 items-center gap-1.5 border-t border-border/60 md:h-[30px] md:gap-2",
            "bottom-0",
            COMPOSER_CONTENT_INSET_CLASS,
          )}
        >
          <div
            ref={leadRef}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-xs md:gap-2"
            data-testid="ae-dock-lead"
          >
            {listOpen ? (
              <span className="shrink-0 font-semibold">{aeDockCountText(total)}</span>
            ) : (
              <span
                className={cn(
                  "flex min-w-0 items-center gap-1.5 overflow-hidden md:gap-2",
                  liveNotice && "h-6 rounded-md bg-emerald-500/15 pr-0.5 pl-1.5",
                )}
                data-testid={liveNotice ? "ae-dock-live" : undefined}
              >
                <ItemIcon item={lead} />
                <ItemBody item={lead} now={now} expanded={liveNotice} />
                {actions(lead, false)}
                {summary.more > 0 && (
                  <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                    +{summary.more}
                    <span className="hidden md:inline"> more</span>
                  </span>
                )}
              </span>
            )}
          </div>
          {!listOpen && summary.badges.length > 0 && (
            <div ref={badgesRef} className="flex shrink-0 items-center gap-1 text-xs md:gap-1.5">
              {summary.badges.map((badge) => (
                <button
                  key={badge.kind}
                  type="button"
                  className={cn(
                    "flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 whitespace-nowrap text-foreground hover:brightness-125",
                    KIND_STYLE[badge.kind].tint,
                  )}
                  title={badge.label}
                  onClick={(event) => toggle("list", event.currentTarget, badge.kind)}
                  data-testid="ae-dock-badge"
                  data-compact={compact ? "" : undefined}
                >
                  <AeTablerSvg
                    node={KIND_STYLE[badge.kind].icon}
                    className={cn("size-3.5", KIND_STYLE[badge.kind].tone)}
                  />
                  <span className={cn("hidden", !compact && "md:inline")}>{badge.label}</span>
                  <span className={cn("font-semibold", !compact && "md:hidden")}>
                    {badge.count}
                  </span>
                </button>
              ))}
            </div>
          )}
          {/* With the track, row 1's caret is the timeline's, so the list has its own. */}
          {pane && (
            <Caret
              open={listOpen}
              total={total}
              controls={listOpen ? trayId : undefined}
              onClick={(event) => toggle(listOpen ? null : "list", event.currentTarget)}
            />
          )}
        </div>
      )}
      {(pane || !liveNotice || open || total > 1) && (pane || summary) ? (
        <span className="order-last flex shrink-0 items-center">
          <Caret
            ref={caretRef}
            open={pane ? timelineOpen : dockOpen}
            total={pane ? 0 : total}
            controls={(pane ? timelineOpen : dockOpen) ? trayId : undefined}
            testId={pane ? "ae-timeline-caret" : undefined}
            onClick={(event) => {
              const closing = open && (!pane || timelineOpen);
              toggle(closing ? null : pane ? "timeline" : "list", event.currentTarget);
            }}
          />
        </span>
      ) : null}
      {open && (
        <div
          id={trayId}
          className={cn(
            "composer-workspace-surface absolute -right-px bottom-full -left-px z-10 rounded-t-2xl border border-b-0 border-border pt-1",
            COMPOSER_CONTENT_INSET_CLASS,
          )}
          ref={setTray}
          // The vault card sits in the chat, which the tray covers.
          onClick={(event) => {
            if ((event.target as Element).closest("[data-ae-closes-tray]")) setOpenTray(null);
          }}
          data-testid="ae-dock-tray"
          data-ae-tray={timelineOpen ? "timeline" : "dock"}
        >
          {pane && <AeQueuedAnswers queued={queuedActs} />}
          <div
            ref={scrollerRef}
            className={
              timelineOpen
                ? // The timeline scrolls up and down only. Its 8 px gutter holds an
                  // open ask's tinted row (-mx-2), which drew a sideways scrollbar
                  // when it reached past the scroller (2026-12-09). A thin bar on a
                  // clear track (the sidebar's colours, always shown) keeps any
                  // track colour off the card.
                  cn(
                    "relative -mx-2 overflow-x-hidden overflow-y-auto overscroll-contain border-b border-border/60 px-2 [scrollbar-color:var(--muted-foreground)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground [&::-webkit-scrollbar-track]:bg-transparent",
                    "max-h-[45dvh] max-md:max-h-[62dvh]",
                  )
                : // Under the track a line parts the list from row 1.
                  pane
                  ? "border-b border-border/60"
                  : "contents"
            }
            data-testid="ae-dock-scroll"
          >
            {dockOpen && (
              <ul
                ref={listRef}
                className={cn(
                  "relative overflow-x-hidden overflow-y-auto overscroll-contain",
                  // Four lines; a confirm or a child's prompt gets up to half the screen to show whole.
                  tallList ? "max-h-[50vh]" : "max-h-[120px]",
                )}
                data-testid="ae-dock-list"
              >
                {(listOpen ? items : confirmItem ? [confirmItem] : []).map((item, index) => (
                  <li
                    key={item.key}
                    data-kind={item.kind}
                    data-child={item.kind === "childPrompt" ? item.childId : undefined}
                    className={cn(index > 0 && "border-t border-border/60")}
                    data-testid="ae-dock-line"
                  >
                    {item.kind === "childPrompt" ? (
                      <AeDockChildPrompt item={item} />
                    ) : (
                      // The strip already shows the item its confirm is for.
                      listOpen && (
                        <div
                          className={cn(
                            "flex min-w-0 items-center gap-2",
                            confirming === item.key ? "min-h-[30px] py-1" : "h-[30px]",
                          )}
                        >
                          <ItemIcon item={item} />
                          <ItemBody item={item} now={now} expanded wrap={confirming === item.key} />
                          <span className="flex-1" />
                          {actions(item, true)}
                        </div>
                      )
                    )}
                    {confirmFor(item)}
                  </li>
                ))}
              </ul>
            )}
            {timelineOpen && (
              <div>
                <AeProgressSheet
                  view={progress}
                  nowMs={nowMs}
                  sessionId={sessionId}
                  questions={questions}
                  popups={popups}
                  handedOff={
                    showHanded && sessionId ? (
                      <AeHandedOffBand
                        sessionId={sessionId}
                        handed={handed}
                        onAnswered={(id) => answeredInBand.current.add(id)}
                      />
                    ) : undefined
                  }
                  heading={<h2 className={cn(TRAY_HEADING, "pt-1")}>Timeline</h2>}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
