// A pending approval that leads with a plain-English line and sizes by risk (2026-11-27).
// The owner: the raw tool JSON hid what the agent wanted, and a read-only `git status` took
// as much room as a file deletion. Read-only is one row, a normal write is the standard
// card, and a destructive command gets a red border, a tag naming the danger, the code open
// behind a Show command toggle with its first line peeking out, and no remember option.
// 2026-12-02: the code starts folded on every card, destructive and cut-off ones included, behind
// a Show toggle; the first-line peek stays visible. 2026-12-01: write and destructive cards take the read-first frame: tags,
// then one capped Read first box, the question, tiles that fill the width and one quiet Reject.
// 2026-12-03: every card draws its choices as one row instead: the question (with the one choice's
// description under it when there is exactly one), then Reject, the other choices as short outline
// buttons, and Approve last as the primary button. Full labels ride in the tooltip and description.

import {
  Fragment,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { CheckIcon, XIcon } from "lucide-react";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { AE_ICON_CHEVRON_RIGHT } from "@/lib/aeAgentsIcons";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  aeCommandParts,
  aeDangerAt,
  aeDestructiveParts,
  type ApprovalSummary,
} from "@/lib/aeApprovalSummary";
import { scrub } from "@/lib/aeApprovalSummaryTools";
import { useAeAiSummary } from "@/hooks/useAeAiSummary";
import { aePermissionQuestion, type AePermissionTileSpec } from "@/lib/aePermissionActions";
import { cn } from "@/lib/utils";
import { AeApprovalPreview } from "./AeApprovalPreview";
import { AeClampedMessage } from "./AeClampedMessage";
import { AeReadFirst } from "./AeReadFirst";
import { ElicitationMessage } from "./ElicitationMessage";

const PEEK_CHARS = 80;
const APPROVE_KEYS = new Set(["approve", "approve_once", "codex_approve"]);

interface AeApprovalSummaryProps {
  summary: ApprovalSummary;
  /** Who asked, shown after the title (the product or policy name). */
  policyLabel?: string;
  onApprove: () => void;
  onReject: () => void;
  /** The write card's tiles; each click sends what its old button sent. */
  actions: readonly (AePermissionTileSpec & { onClick: () => void })[];
  rejectComponentId?: string;
  /** Test id of the tile grid (the Codex command card keeps its own). */
  actionsTestId?: string;
  /** A node inside the card that `useAeRevealTop` measures from. */
  revealRef?: RefObject<HTMLSpanElement | null>;
  /** Only the options beyond Approve and Reject (remember, auto mode, ...): the read row's More panel. */
  extras?: ReactNode;
  /** Whether `extras` offers anything beyond Approve and Reject (remember, auto mode, ...). */
  hasMore?: boolean;
  /** The sub-agent requester line, when the prompt was mirrored up. */
  requester?: ReactNode;
  className?: string;
}

export function AeApprovalSummary({
  summary,
  policyLabel,
  onApprove,
  onReject,
  actions,
  rejectComponentId,
  actionsTestId,
  revealRef,
  extras,
  hasMore = false,
  requester,
  className,
}: AeApprovalSummaryProps) {
  const { risk, kind, text, cwd, code, danger, truncated } = summary;
  const [moreOpen, setMoreOpen] = useState(false);
  // Alert drops a ref, so a hidden marker finds the card. A permission card takes no digit.
  const keysMarker = useRef<HTMLSpanElement>(null);
  useAeCardKeyRegistration({
    kind: "permission",
    root: () => keysMarker.current?.closest<HTMLElement>('[role="alert"]') ?? null,
    escape: () => {
      onReject();
      return true;
    },
  });
  const moreId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const oneDescId = useId();
  // Haiku's plain-English rewrite of a line no agent wrote. It leads; the derived line stays
  // visible under it, so a line steered by crafted arguments is never the only description.
  const aiText = useAeAiSummary(summary);
  const isEdit = kind === "edit";
  // The first line of the command stays visible, so the agent's own words are never the only
  // thing on a card whose code is folded.
  // A destructive chain leads with its destructive commands (two lines at most), a tag each.
  const parts =
    risk === "destructive" && kind === "command" && code ? aeDestructiveParts(code) : [];
  const dangers =
    parts.length > 0 ? [...new Set(parts.map((p) => p.label))] : danger ? [danger] : [];
  const peek =
    kind === "command" && code
      ? parts.length > 0
        ? aeDestructivePeek(code, parts)
        : firstLine(code)
      : null;
  const peekLine = peek ? (
    <code
      className={cn(
        "block w-0 min-w-full font-mono text-xs text-muted-foreground",
        // Every destructive part shows: no clamp, each part is cut short around its match.
        parts.length > 0 ? "break-all whitespace-normal" : "truncate whitespace-nowrap",
      )}
      data-testid="approval-command-peek"
    >
      {peek}
    </code>
  ) : null;
  // On a destructive card the derived line stays the main line and the AI sentence sits under
  // it, muted: a sentence steered by crafted arguments must not lead on the red card.
  const aiFirst = risk !== "destructive";
  const aiLine = aiText ? (
    <span className="flex flex-col" data-testid="approval-ai-summary">
      <span
        className={aiFirst ? "text-base text-foreground" : "text-sm text-muted-foreground"}
        data-testid="approval-ai-text"
      >
        {scrub(aiText)}
      </span>
      <span className="text-xs text-muted-foreground">AI summary</span>
    </span>
  ) : null;
  const agentLine = summary.agentText ? (
    <span className="text-sm text-muted-foreground" data-testid="approval-agent-says">
      Agent says: {summary.agentText}
    </span>
  ) : null;
  const codeLabel = isEdit ? "diff" : kind === "tool" ? "details" : "command";
  const codeBlock = code ? <AeApprovalPreview text={code} fold label={codeLabel} /> : null;

  if (risk === "read") {
    const toggleClass =
      "-mx-1 flex items-center gap-0.5 rounded-md px-1 hover:bg-muted hover:text-foreground";
    const chevron = (open: boolean) => (
      <AeTablerSvg
        node={AE_ICON_CHEVRON_RIGHT}
        className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")}
      />
    );
    const metaParts: ReactElement[] = [];
    if (aiText) metaParts.push(<span key="ai">AI summary</span>);
    if (aiText)
      metaParts.push(
        <span
          key="own"
          className="min-w-0 [overflow-wrap:anywhere]"
          data-testid="approval-summary-text"
        >
          {text}
        </span>,
      );
    if (code) {
      metaParts.push(
        <button
          key="details"
          type="button"
          onClick={() => setDetailsOpen((was) => !was)}
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          data-testid="ae-approval-details-toggle"
          className={toggleClass}
        >
          Details
          {chevron(detailsOpen)}
        </button>,
      );
    }
    if (hasMore) {
      metaParts.push(
        <button
          key="more"
          type="button"
          onClick={() => setMoreOpen((was) => !was)}
          aria-expanded={moreOpen}
          aria-controls={moreId}
          data-testid="ae-approval-more-toggle"
          className={toggleClass}
        >
          More options
          {chevron(moreOpen)}
        </button>,
      );
    }
    return (
      <Alert
        data-testid="approval-card"
        data-state="pending"
        data-risk="read"
        className={cn("@container/read flex flex-col gap-1 py-2 px-4", className)}
      >
        <span ref={keysMarker} hidden />
        {requester}
        <div className="flex flex-wrap items-center gap-2" data-testid="approval-read-row">
          <div className="flex min-w-0 flex-1 basis-60 gap-2">
            <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-success" />
            <span className="flex min-w-0 flex-1 flex-col">
              {aiText ? (
                <span
                  className="text-base text-foreground [overflow-wrap:anywhere]"
                  data-testid="approval-ai-summary"
                >
                  <span data-testid="approval-ai-text">{scrub(aiText)}</span>
                </span>
              ) : (
                <span
                  className="text-ui [overflow-wrap:anywhere]"
                  data-testid="approval-summary-text"
                >
                  {text}
                </span>
              )}
              {metaParts.length > 0 && (
                <span
                  className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"
                  data-testid="approval-meta-line"
                >
                  {metaParts.map((part, i) => (
                    <Fragment key={part.key}>
                      {i > 0 && <span aria-hidden>·</span>}
                      {part}
                    </Fragment>
                  ))}
                </span>
              )}
            </span>
          </div>
          <div className="flex @max-[30rem]/read:w-full @max-[30rem]/read:[&>button]:flex-1 gap-2">
            <Button
              size="sm"
              onClick={onApprove}
              aria-label={`Approve: ${text}`}
              componentId="approval.approve"
            >
              <CheckIcon className="mr-1 size-3.5" />
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onReject}
              aria-label={`Reject: ${text}`}
              componentId="approval.reject"
            >
              <XIcon className="mr-1 size-3.5" />
              Reject
            </Button>
          </div>
        </div>
        {peekLine}
        {agentLine}
        {code && (
          <AeApprovalPreview
            text={code}
            fold
            label={codeLabel}
            controlled={{ open: detailsOpen, id: detailsId }}
          />
        )}
        {hasMore && (
          <div id={moreId} hidden={!moreOpen} className="flex flex-wrap gap-2">
            {extras}
          </div>
        )}
      </Alert>
    );
  }

  const destructive = risk === "destructive";
  const single = actions.length === 1 ? actions[0] : null;
  // Approve sits last, the strongest remember choice farthest from it: Reject, others (reversed), Approve.
  // With no approve key, no choice is primary: every choice stays an outline button in its order.
  const approveAction = actions.find((a) => APPROVE_KEYS.has(a.key));
  const rest = actions.filter((a) => a !== approveAction);
  const others = approveAction ? rest.reverse() : rest;
  // Reject plus the choices. On a phone the row is a 2-column grid; an odd count lets the last button span.
  const buttonCount = 1 + actions.length;
  const lastSpans = buttonCount % 2 === 1;
  return (
    <Alert
      data-testid="approval-card"
      data-state="pending"
      data-risk={risk}
      className={cn(
        "flex flex-col gap-2 py-3 px-4",
        destructive && "border-destructive",
        className,
      )}
    >
      {/* Alert drops a ref, so a marker inside it stands for the card (useAeRevealTop). */}
      {revealRef && <span ref={revealRef} hidden />}
      <span ref={keysMarker} hidden />
      <AlertTitle className="flex flex-wrap items-center gap-2 text-ui">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            destructive ? "bg-destructive" : "bg-yellow-600 dark:bg-yellow-400",
          )}
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {summary.title ??
            (isEdit ? "Edit a file" : kind === "tool" ? "Tool request" : "Run a command")}
        </span>
        {policyLabel && (
          <span className="min-w-0 text-muted-foreground text-sm [overflow-wrap:anywhere]">
            · {policyLabel}
          </span>
        )}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {requester}
        {((destructive && dangers.length > 0) || truncated) && (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            {destructive &&
              dangers.map((label) => (
                <span
                  key={label}
                  className="rounded bg-destructive/10 px-1.5 py-0.5 font-semibold text-destructive"
                  data-testid="approval-danger-tag"
                >
                  {label}
                </span>
              ))}
            {truncated && (
              <span
                className="rounded bg-muted px-1.5 py-0.5 font-semibold text-foreground"
                data-testid="approval-cutoff-tag"
              >
                {kind === "command" ? "command cut off" : "preview cut off"}
              </span>
            )}
          </span>
        )}
        <AeReadFirst reading="">
          {aiFirst && aiLine}
          {summary.fullMessage ? (
            <>
              <span
                className="block truncate text-base text-foreground"
                data-testid="approval-summary-text"
              >
                {text}
              </span>
              <div data-testid="approval-full-message">
                <ElicitationMessage message={summary.fullMessage} />
              </div>
            </>
          ) : (
            <div
              className={
                aiText && aiFirst ? "text-sm text-muted-foreground" : "text-base text-foreground"
              }
              data-testid="approval-summary-text"
            >
              <AeClampedMessage message={text} lines={3} plain />
            </div>
          )}
          {!aiFirst && aiLine}
          {agentLine}
          {peekLine}
          {codeBlock}
          {cwd && (
            <code
              data-testid="approval-cwd"
              className="w-fit max-w-full rounded bg-muted px-1 py-0.5 font-mono text-sm [overflow-wrap:anywhere]"
            >
              {cwd}
            </code>
          )}
        </AeReadFirst>
        <div className="@container/oneq min-w-0" data-testid="approval-one-row-wrap">
          <div className="flex flex-wrap items-center gap-2" data-testid="approval-one-row">
            <div className="flex min-w-0 flex-1 basis-40 flex-col">
              <span
                className="block min-w-0 text-ui font-medium text-foreground"
                data-testid="approval-question"
              >
                {aePermissionQuestion(summary)}
              </span>
              {single?.description && (
                <span
                  id={`${oneDescId}-${single.key}`}
                  className="text-sm text-muted-foreground"
                  data-testid="approval-one-row-description"
                >
                  {single.description}
                </span>
              )}
            </div>
            <div
              className="flex min-w-0 max-w-full flex-wrap justify-end gap-2 @max-[30rem]/oneq:grid @max-[30rem]/oneq:w-full @max-[30rem]/oneq:grid-cols-2 @max-[30rem]/oneq:[&>button]:w-full"
              data-testid={actionsTestId}
            >
              {/* One provider for the row, so moving between tiles skips the open delay. */}
              <TooltipProvider>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onReject}
                  componentId={rejectComponentId}
                >
                  <XIcon className="mr-1 size-3.5" />
                  Reject
                </Button>
                {[...others, ...(approveAction ? [approveAction] : [])].map((action) => {
                  const isApprove = action === approveAction;
                  const isLast =
                    isApprove || (!approveAction && action === others[others.length - 1]);
                  const shown = action.shortLabel ?? action.label;
                  const full = action.description
                    ? `${action.label}. ${action.description}`
                    : action.label;
                  // Every approving tile wears the check, so "Don't ask again" reads as an approve too.
                  const approves = isApprove || action.key === "remember";
                  const hasTip = shown !== action.label || (action.description && !single);
                  const descId = `${oneDescId}-${action.key}`;
                  return (
                    <Fragment key={action.key}>
                      {hasTip && !single && (
                        <span id={descId} className="sr-only">
                          {full}
                        </span>
                      )}
                      <TileTip
                        show={!!hasTip}
                        label={action.label}
                        description={action.description}
                      >
                        <Button
                          size="sm"
                          variant={isApprove ? "default" : "outline"}
                          className={
                            isLast && lastSpans ? "@max-[30rem]/oneq:col-span-2" : undefined
                          }
                          onClick={action.onClick}
                          componentId={action.componentId}
                          aria-describedby={
                            single
                              ? action.description
                                ? descId
                                : undefined
                              : hasTip
                                ? descId
                                : undefined
                          }
                          data-testid={action.testId}
                        >
                          {approves && <CheckIcon className="mr-1 size-3.5" />}
                          {shown}
                        </Button>
                      </TileTip>
                    </Fragment>
                  );
                })}
              </TooltipProvider>
            </div>
          </div>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/**
 * A tile's hover tip: a narrow card with the full label over its description, in place of the
 * native title tooltip, which draws one long line. Screen readers keep the sr-only description.
 * The row's TooltipProvider sits around every tile.
 */
function TileTip({
  show,
  label,
  description,
  children,
}: {
  show: boolean;
  label: string;
  description?: string;
  children: ReactElement;
}) {
  if (!show) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="top"
        className="max-w-64 flex-col items-start gap-1 text-left [overflow-wrap:anywhere]"
        data-testid="approval-tile-tip"
      >
        <span className="font-medium">{label}</span>
        {description && <span className="text-muted-foreground">{description}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/** How much of each destructive part a peek keeps, so two parts fit two lines of a phone card. */
const PART_CHARS = 48;

/**
 * The destructive commands first, each cut to `PART_CHARS` around where its destructive part
 * starts (so a long `echo '…'$(rm -rf ~)` still shows the rm), joined with " · ", and how many
 * other commands run with them. A short command that is the only one peeks as its first line.
 */
function aeDestructivePeek(code: string, parts: readonly { part: string }[]): string {
  const first = firstLine(code);
  const all = aeCommandParts(code);
  if (parts.length === 1 && all.length === 1 && parts[0]!.part.length <= PEEK_CHARS) return first;
  const cut = (part: string) => {
    if (part.length <= PART_CHARS) return part;
    const from = Math.max(0, Math.min(aeDangerAt(part) - 12, part.length - PART_CHARS));
    const end = from + PART_CHARS;
    return `${from > 0 ? "…" : ""}${part.slice(from, end)}${end < part.length ? "…" : ""}`;
  };
  const lead = parts.map((p) => cut(p.part)).join(" · ");
  const others = all.length - parts.length;
  return others > 0 ? `${lead} (+${others} more)` : lead;
}

function firstLine(code: string): string {
  const lines = code.split("\n").filter((l) => l.trim() !== "");
  // A leading comment says nothing about what runs: peek the first line that is not one,
  // unless every line is a comment.
  const shown = lines.findIndex((l) => !l.trim().startsWith("#"));
  const first = (lines[shown < 0 ? 0 : shown] ?? "").trim();
  const cut = first.length > PEEK_CHARS ? `${first.slice(0, PEEK_CHARS - 1)}…` : first;
  const more = lines.length - 1;
  return more > 0 ? `${cut} (+${more} more ${more === 1 ? "line" : "lines"})` : cut;
}
