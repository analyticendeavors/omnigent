// Inline approval / option-picker card rendered when the server
// emits an MCP-shape `response.elicitation_request`.
//
// Render modes (decided in order):
//
//   - **ExitPlanMode plan review** — when the elicitation carries a
//     structured `exitPlanMode` payload (the PermissionRequest
//     endpoint stamps the full tool_input when the gated tool is
//     Claude's built-in ExitPlanMode). Renders the plan markdown
//     plus approve / approve-in-auto-mode / reject-with-feedback
//     actions — see `ExitPlanModeReview`.
//
//   - **AskUserQuestion form** — when the elicitation carries a
//     structured `askUserQuestion` payload (the PermissionRequest
//     endpoint stamps this when the gated tool is Claude's built-in
//     AskUserQuestion). Renders a multi-question form with radio
//     inputs for single-select, checkboxes for multi-select. Submit
//     posts the gathered answers as `content.answers`.
//
//   - **Option buttons** — when `requestedSchema` is
//     `{properties: {answer: {enum: [...]}}}`. Currently no
//     producer emits this for built-in AskUserQuestion, but the
//     branch is kept for future MCP-elicitation flows that ride
//     the same card.
//
//   - **Binary approve/reject** — everything else (policy ASK,
//     PermissionRequest for non-AskUserQuestion tools).
//
// Submit posts through `chatStore.submitApproval`, which:
//   1. optimistically flips the block to "responded" (instant UI),
//   2. calls `approve(targetSessionId, elicitationId, {action, content?})`
//      on `POST /v1/sessions/{id}/elicitations/{eid}/resolve`,
//   3. rolls back to "pending" on network error.

import { useContext, useRef } from "react";
import {
  CheckIcon,
  ClipboardListIcon,
  ClockIcon,
  ExternalLinkIcon,
  InfoIcon,
  MessageCircleQuestionMark,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDescendantSession } from "@/hooks/useChildSessions";
import { summarizeApproval } from "@/lib/aeApprovalSummary";
import { aePermissionActions } from "@/lib/aePermissionActions";
import { withApprovalSource } from "@/lib/aeApprovalSource";
import { aeChoiceField, aeShortChoiceLabels } from "@/lib/aeChoiceButtons";
import {
  AE_TYPED_FIELD,
  aeTypedAnswered,
  aeTypedDecline,
  aeTypedFor,
  useAeTypedOwnChat,
} from "@/lib/aeTypedAnswer";
import { aeChoiceCardParts } from "@/lib/aeChoiceCard";
import { aeIsPairAllowCard } from "@/lib/aePairAllow";
import { aeOptionLabel, aeSplitReading } from "@/lib/aeReadFirst";
import { aeAnswerVia, useAeRevealTop } from "@/hooks/useAeRevealTop";
import { AE_EXPLAIN_MORE_FEEDBACK, aeIsExplainMore } from "@/lib/aeExplainMore";
import {
  useAeAskCard,
  useAeFinishedCard,
  useAeMasterCard,
  useAeQueueCard,
} from "@/lib/aeMasterCard";
import { useAeBriefCard } from "@/lib/aeBriefCard";
import { parseAeSlotsFull } from "@/lib/aeSlotsFull";
import {
  type AskUserQuestionPayload,
  castAskUserQuestionPayload,
  exitPlanModePlan,
  parseAskUserQuestionPreview,
} from "@/lib/askUserQuestion";
import { isNativePolicyName, nativeCodingAgentForPolicyName } from "@/lib/nativeCodingAgents";
import { formatPreview } from "@/lib/previewFormat";
import type { RenderItem } from "@/lib/renderItems";
import { Link, useLocation } from "@/lib/routing";
import { sessionNavigationSearch } from "@/lib/sessionNavigation";
import type { CodexPersistMode, RememberScope } from "@/lib/types";
import { cn } from "@/lib/utils";
import { childPrimaryLabel } from "@/shell/subagentLabel";
import { useChatStore } from "@/store/chatStore";
import {
  ConversationScopeContext,
  useScopedConversationId,
} from "@/components/chat/conversationScope";
import { AeApprovalPreview, aeFoldsApprovalPreview } from "./AeApprovalPreview";
import { AeAnsweredLine } from "./AeAnsweredLine";
import { AeApprovalSummary } from "./AeApprovalSummary";
import { AeChoiceButtons } from "./AeChoiceButtons";
import { AeClampedMessage } from "./AeClampedMessage";
import { AeReadFirst } from "./AeReadFirst";
import { AeAnsweredFinished, AeFinishedListCard } from "./AeFinishedListCard";
import { AeAnsweredFixes, AeFixListCard } from "./AeFixListCard";
import { useAeFixCard } from "@/lib/aeFixCard";
import { AeAnsweredBrief, AeBriefCard } from "./AeBriefCard";
import { AeAnsweredQueue, AeQueueCard } from "./AeQueueCard";
import { AeAnsweredAsk, AeAnsweredQuestion, AeAskCard, AeQuestionCard } from "./AeQuestionCard";
import { AeSlotsFullBody } from "./AeSlotsFullBody";
import { AskUserQuestionForm, type AskUserQuestionAnswers } from "./AskUserQuestionForm";
import {
  type ElicitationAnswers,
  ElicitationSchemaForm,
  schemaFields,
} from "./ElicitationSchemaForm";
import { ExitPlanModeReview } from "./ExitPlanModeReview";

const AUTO_RESOLVED_DETAIL =
  "This request was answered outside this view, for example in the " +
  "agent's own terminal, another tab, or the approve page.";

/**
 * Extract the answer-option labels from an AskUserQuestion-shaped
 * ``requestedSchema``. Returns an empty array for any other schema.
 *
 * Currently unused for built-in AskUserQuestion (which routes
 * through PermissionRequest with a content_preview rather than a
 * structured schema), but kept for MCP-elicitation paths that may
 * emit this shape.
 */
function extractOptionLabels(schema: Record<string, unknown>): string[] {
  const properties = schema.properties;
  if (!properties || typeof properties !== "object") return [];
  // Only when ``answer`` is the whole question. A schema pairing it with, say,
  // a required ``reason`` renders as buttons that submit the answer and drop
  // the reason the server said it needed; that shape belongs to the form.
  if (Object.keys(properties as Record<string, unknown>).length !== 1) return [];
  const answer = (properties as Record<string, unknown>).answer;
  if (!answer || typeof answer !== "object") return [];
  const enumValues = (answer as Record<string, unknown>).enum;
  if (!Array.isArray(enumValues)) return [];
  return enumValues.filter((v): v is string => typeof v === "string" && v.length > 0);
}

/**
 * Verdict submitter — same signature as `chatStore.submitApproval`.
 * Injectable so surfaces outside the active chat (the Inbox page)
 * can route the verdict to the owning session themselves.
 */
export type SubmitApprovalFn = (
  elicitationId: string,
  action: "accept" | "decline",
  content?: Record<string, unknown>,
  meta?: Record<string, unknown>,
) => void;

/** Sub-agent session behind a prompt mirrored into an ancestor's view. */
export interface SubagentRequester {
  /** Sub-agent session that owns the prompt, e.g. ``"conv_child123"``. */
  sessionId: string;
  /** Session whose view shows the mirrored card, e.g. ``"conv_root"``. */
  ancestorSessionId: string;
}

/**
 * Names and links the sub-agent behind a mirrored prompt, so the card is not
 * read as a request from the session being viewed.
 */
function SubagentRequesterLine({ sessionId, ancestorSessionId }: SubagentRequester) {
  const child = useDescendantSession(ancestorSessionId, sessionId);
  const search = sessionNavigationSearch(useLocation().search);
  const label = (child && childPrimaryLabel(child)) || null;
  const link = (
    <Link
      to={{ pathname: `/c/${sessionId}`, search }}
      componentId="approval.open_subagent"
      className="font-medium text-foreground"
    >
      {label ?? "sub-agent"}
    </Link>
  );
  return (
    <span data-testid="approval-card-requester" className="text-sm">
      {label ? <>Requested by sub-agent {link}</> : <>Requested by a {link}</>}
    </span>
  );
}

interface ApprovalCardProps {
  elicitationId: string;
  message: string;
  phase: string;
  policyName: string;
  contentPreview: string;
  requestedSchema: Record<string, unknown>;
  /**
   * Standalone approval page URL when the elicitation uses URL mode.
   * When present, the pending card renders a link to the approval page
   * instead of inline approve/reject buttons.
   */
  url?: string | null;
  status: "pending" | "responded";
  response: {
    action: "accept" | "decline" | "cancel" | "auto_resolved";
    /** Why an `auto_resolved` card has no verdict; see `ElicitationBlock`. */
    reason?: "unanswered";
    content?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
  } | null;
  /**
   * Structured AskUserQuestion payload — set when the server-side
   * PermissionRequest endpoint detected the gated tool is
   * AskUserQuestion. Carries the FULL question + options structure
   * (not truncated like `contentPreview`). Optional/null for
   * other elicitations.
   */
  askUserQuestion?: Record<string, unknown> | null;
  /**
   * Full ExitPlanMode tool_input (untruncated) — set when the
   * server-side PermissionRequest endpoint detected the gated tool
   * is ExitPlanMode. The card renders `plan` as markdown with
   * plan-review actions. Optional/null for other elicitations.
   */
  exitPlanMode?: Record<string, unknown> | null;
  /**
   * Structured Codex command approval details. When present, the
   * card renders command metadata instead of the raw JSON preview.
   */
  codexCommand?: {
    command: string;
    cwd: string | null;
    reason: string | null;
    execPolicyAmendment: string[] | null;
  } | null;
  /**
   * Claude-native edit-tool prompts only: when true, the binary
   * approve/reject card also offers an "Accept & allow all edits"
   * button. Accepting through it asks the server to switch the
   * session into Claude Code's ``acceptEdits`` mode (the web
   * equivalent of the native shift+tab toggle). Absent/false for
   * every other elicitation, so the button never renders where the
   * mode switch would be a no-op.
   */
  allowAllEdits?: boolean;
  /** The server cut the preview at its cap (`content_truncated`); a cut preview is approve-once only. */
  contentTruncated?: boolean;
  /**
   * Eligible Claude-native tool prompts: when true, the card offers an
   * "Approve & switch to auto mode" button — accept plus a session-scoped
   * ``setMode(auto)``, so Claude reviews this session's later permissions
   * automatically. Absent/false where the switch was never offered.
   */
  allowAutoMode?: boolean;
  /**
   * Claude-native non-edit tool prompts only: when set, the binary
   * approve/reject card also offers an "Approve & don't ask again for
   * <host|tool>" button. Accepting through it asks the server to
   * install a session-scoped allow rule for the tool (scoped to
   * ``host`` for WebFetch, tool-wide otherwise) — the web equivalent
   * of Claude Code's native "don't ask again" permission option, so
   * same-scope calls stop re-prompting. Absent/null for every other
   * elicitation (edit tools take the ``allowAllEdits`` path instead).
   */
  rememberScope?: RememberScope | null;
  /** Codex-native MCP persistence scopes advertised by the request. */
  codexPersistModes?: CodexPersistMode[];
  /** The server-stamped tool name; `mcp:<server>` marks a relayed MCP server ask. */
  toolName?: string | null;
  /**
   * Verdict submitter override. Defaults to `chatStore.submitApproval`
   * (the in-chat path: optimistic block flip + resolve POST + rollback).
   * The Inbox page passes its own handler because its cards belong to
   * sessions other than the chat store's active one.
   */
  onSubmit?: SubmitApprovalFn;
  /** Set when the prompt was mirrored up from a sub-agent session. */
  requester?: SubagentRequester | null;
  /** The conversation this card is drawn in; the master chat's question card needs it (AE). */
  conversationId?: string | null;
  /** Extra classes for the card container, e.g. to drop its border when embedded. */
  className?: string;
}

const EMPTY_CODEX_PERSIST_MODES: CodexPersistMode[] = [];

/** A long label wraps inside its button row; a one-line one keeps the sm button's 28px. */
const WRAPPING_BUTTON =
  "h-auto min-h-7 max-w-full shrink py-[3px] text-left leading-5 wrap-anywhere whitespace-normal [&>svg]:mt-0.5 [&>svg]:self-start";

export function ApprovalCard({
  elicitationId,
  message,
  phase,
  policyName,
  contentPreview,
  requestedSchema,
  url,
  status,
  response,
  askUserQuestion,
  exitPlanMode,
  codexCommand,
  allowAllEdits,
  contentTruncated,
  allowAutoMode,
  rememberScope,
  codexPersistModes = EMPTY_CODEX_PERSIST_MODES,
  toolName,
  onSubmit,
  requester,
  conversationId,
  className,
}: ApprovalCardProps) {
  // In a side-chat pane this resolves to the child id, so the verdict targets
  // the child's elicitation rather than the main conversation's. null (the main
  // transcript) leaves submitApproval on its active-conversation default.
  const scopedConversationId = useContext(ConversationScopeContext);
  const cardRef = useRef<HTMLSpanElement>(null);
  const submitVerdict: SubmitApprovalFn =
    onSubmit ??
    ((id, action, content, meta) => {
      const store = useChatStore.getState();
      // The card is the source of every verdict it submits (the server logs it).
      const withSource = withApprovalSource("card", meta);
      // Pass the child id only when scoped so a side-chat verdict targets the child.
      if (scopedConversationId) {
        void store.submitApproval(id, action, content, withSource, scopedConversationId);
      } else {
        void store.submitApproval(id, action, content, withSource);
      }
    });
  const submit = aeAnswerVia(cardRef, submitVerdict);
  const submitBinary = (action: "accept" | "decline") => {
    submit(elicitationId, action);
  };
  const submitOption = (label: string) => {
    submit(elicitationId, "accept", { answer: label });
  };
  const submitSchemaAnswers = (content: ElicitationAnswers, meta?: Record<string, unknown>) => {
    // AE: only the "always allow these two" tile passes `meta`.
    if (meta) submit(elicitationId, "accept", content, meta);
    else submit(elicitationId, "accept", content);
  };
  const submitAnswers = (answers: AskUserQuestionAnswers) => {
    // ``content`` is MCP's ``ElicitResult.content``: a flat
    // ``{[field]: scalar | string[]}`` map, where each AskUserQuestion
    // question text is one "field". Wrapping in a nested ``answers``
    // object would fail server-side schema validation (content values
    // must be str / int / float / bool / list[str] / null).
    submit(elicitationId, "accept", answers);
  };
  const submitExecPolicyAmendment = (amendment: string[]) => {
    submit(elicitationId, "accept", { execpolicy_amendment: amendment });
  };
  const submitAutoMode = () => {
    submit(elicitationId, "accept", { allow_auto_mode: true });
  };
  const submitAllowAllEdits = () => {
    // Accept AND ask the server to switch the session's permission
    // mode. The server reads ``content.allow_all_edits`` and echoes a
    // ``setMode`` permission update back to the PermissionRequest
    // hook: ``acceptEdits`` for edit-tool prompts, ``auto`` when the
    // gated tool is ExitPlanMode (the plan card's "Yes, and use auto
    // mode" action — same flag, server picks the mode).
    submit(elicitationId, "accept", { allow_all_edits: true });
  };
  const submitRemember = () => {
    // Accept AND ask the server to install a session-scoped allow rule
    // so the same scope stops prompting. The server reads
    // ``content.remember`` and re-derives the rule scope (WebFetch
    // domain or tool-wide) from the gated tool itself — the client only
    // signals intent, never the rule — then echoes an ``addRules``
    // permission update back to the PermissionRequest hook.
    submit(elicitationId, "accept", { remember: true });
  };
  const submitCodexPersist = (mode: CodexPersistMode) => {
    submit(elicitationId, "accept", undefined, { persist: mode });
  };
  const submitPlanRejection = (feedback: string) => {
    // The typed feedback rides on `content.feedback`; the server
    // forwards it to Claude as the deny `message`, so Claude stays in
    // plan mode and revises toward it. Empty feedback → plain decline.
    const trimmed = feedback.trim();
    submit(elicitationId, "decline", trimmed ? { feedback: trimmed } : undefined);
  };

  // Mode detection. Prefer the server-stamped structured payload
  // (full, non-truncated); fall back to parsing the content_preview
  // JSON for backwards compatibility with elicitations published
  // before the structured field was added.
  const askPayload: AskUserQuestionPayload | null =
    castAskUserQuestionPayload(askUserQuestion) ?? parseAskUserQuestionPreview(contentPreview);
  // ExitPlanMode plan review: the server stamps the full tool_input
  // as `exit_plan_mode`; a usable plan card needs the `plan` markdown
  // string. Anything else falls back to the binary card.
  const planMarkdown = exitPlanModePlan(exitPlanMode);
  const isExitPlanMode = planMarkdown !== null;
  const optionLabels = askPayload === null ? extractOptionLabels(requestedSchema) : [];
  const shortOptionLabels = aeShortChoiceLabels(optionLabels);
  const isAskUserQuestion = askPayload !== null;
  // Claude's own question card, the one whose decline feedback reaches the model: it alone
  // offers "Explain more" and reads as having asked for it.
  const aeCanExplainMore =
    !isExitPlanMode && isAskUserQuestion && policyName === "claude_native_permission";
  const isMultiChoice = optionLabels.length > 0;
  // Any other schema that names fields: a free-form string, several
  // properties, an enum under a name other than ``answer``. These used to
  // fall through to Approve / Reject, which cannot answer them.
  const schemaFormFields =
    askPayload === null && !isMultiChoice ? schemaFields(requestedSchema) : [];
  const isSchemaForm = schemaFormFields.length > 0;
  // AE: a one-field enum of 2 to 4 values is one button per value, not a form.
  const aeChoice = isSchemaForm ? aeChoiceField(requestedSchema) : null;
  const aeCard = useAeMasterCard(requestedSchema, conversationId, requester != null, toolName);
  const aeFinished = useAeFinishedCard(requestedSchema, conversationId, requester != null);
  const aeFixes = useAeFixCard(requestedSchema, conversationId, requester != null);
  const aeAsk = useAeAskCard(requestedSchema, conversationId, requester != null, toolName);
  const aeQueue = useAeQueueCard(requestedSchema, conversationId, requester != null);
  const aeBrief = useAeBriefCard(requestedSchema, conversationId, requester != null, toolName);
  const isCodexCommandApproval = codexCommand !== null && codexCommand !== undefined;
  // A pending card taller than the chat view opens at its top (AE).
  useAeRevealTop(cardRef, status === "pending", elicitationId, conversationId);
  // External URL: the elicitation points to a third-party page (OAuth,
  // external MCP server, etc.) — show a link. Our own /approve/...
  // paths are handled inline with approve/reject buttons.
  const isExternalUrl = typeof url === "string" && url.length > 0 && !url.startsWith("/approve/");
  // AE: who asks, what to read and the question of a choice card.
  const aeChoiceParts =
    aeChoice && !isExternalUrl ? aeChoiceCardParts(message, toolName, aeChoice) : null;
  // AE: the reply box for the owner's own words on a choice card.
  const aeTypedOwn = useAeTypedOwnChat(elicitationId);
  const aeAskMode = aeAsk?.typed ? "answer" : undefined;
  const aeTyped = aeTypedFor(aeAsk ? aeAskMode : aeChoice?.typed, {
    elicitationId,
    inOwnChat: !onSubmit && !requester && !scopedConversationId && aeTypedOwn,
    answer: (words) => submit(elicitationId, "accept", { [AE_TYPED_FIELD]: words }),
    decline: aeAnswerVia(cardRef, (words: string) => {
      void aeTypedDecline({ elicitationId, words });
    }),
  });
  // What the header's "· <tag>" slot shows. Native bridges stamp a synthetic
  // `policy_name` (provenance, not a policy anyone wrote), so name the product
  // that asked — and show nothing when the stamp names no vendor. A real policy
  // name renders verbatim so users can tell which of their policies asked.
  const isNativePolicy = isNativePolicyName(policyName);
  const policyLabel = isNativePolicy
    ? (nativeCodingAgentForPolicyName(policyName)?.displayName ?? "")
    : policyName;
  // Native prompts also stamp a constant, internal-sounding phase
  // ("pre_tool_use", "codex_command_approval", ...). It carries no
  // information the card doesn't already show, so hide it for them.
  const showPhase = phase !== "" && !isNativePolicy;
  const askUserQuestionTitle =
    policyName.startsWith("agy_") || phase.startsWith("agy_")
      ? "Antigravity needs your input"
      : policyName.startsWith("codex_") || phase.startsWith("codex_")
        ? "Codex needs input"
        : policyName.startsWith("cursor_") || phase.startsWith("cursor_")
          ? "Cursor has questions"
          : "Claude has questions";

  // Hide the raw JSON preview for AskUserQuestion (the form already
  // renders the questions + options structurally) and for option-
  // button mode (the buttons render the choices). Codex command
  // approvals get a dedicated command render below, so showing the
  // transport JSON would expose unrelated ids and duplicate details.
  const formattedPreview =
    isAskUserQuestion || isExitPlanMode || isMultiChoice || isSchemaForm || isCodexCommandApproval
      ? ""
      : formatPreview(contentPreview);
  const execPolicyAmendment =
    codexCommand?.execPolicyAmendment && codexCommand.execPolicyAmendment.length > 0
      ? codexCommand.execPolicyAmendment
      : null;
  const acceptedWithExecPolicy =
    Array.isArray(response?.content?.execpolicy_amendment) &&
    response.content.execpolicy_amendment.every((entry) => typeof entry === "string");
  const acceptedAllEdits = response?.content?.allow_all_edits === true;
  const acceptedAutoMode =
    response?.action === "accept" && response.content?.allow_auto_mode === true;
  const acceptedRemember = response?.content?.remember === true;
  const acceptedCodexPersist = response?.["_meta"]?.persist;
  // Persistent "don't ask again" affordance: label by the WebFetch
  // domain when present, else the tool name. Drives the third binary
  // button and the responded-state pill.
  const rememberTarget = rememberScope ? (rememberScope.host ?? rememberScope.tool) : null;
  // Tooltip spelling out the scope — the tool-wide case (no host) is a
  // broad grant (every call to the tool), so make that explicit rather
  // than letting the short button label imply a narrower scope.
  const rememberTitle = rememberScope
    ? rememberScope.host
      ? `Won't ask again for ${rememberScope.host} for the rest of this session`
      : `Won't ask again for any ${rememberScope.tool} call for the rest of this session`
    : undefined;
  // Only the slot cap's own ask, and only where the card would show plain Approve/Reject.
  const slotsFull =
    phase === "request" &&
    /^(ae_)?slot_cap$/.test(policyName) &&
    !isExternalUrl &&
    !aeChoice &&
    !isSchemaForm &&
    !isMultiChoice
      ? parseAeSlotsFull(message)
      : null;
  // The options beyond Approve and Reject; the summary card's read row offers them behind More.
  const binaryExtras = (
    <>
      {codexPersistModes.includes("session") && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => submitCodexPersist("session")}
          componentId="approval.approve_session"
        >
          <CheckIcon className="mr-1 size-3.5" />
          Approve for this session
        </Button>
      )}
      {codexPersistModes.includes("always") && (
        <Button
          size="sm"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={() => submitCodexPersist("always")}
          componentId="approval.approve_always"
        >
          <CheckIcon className="mr-1 size-3.5" />
          Always allow
        </Button>
      )}
      {allowAutoMode && (
        <Button
          size="sm"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={submitAutoMode}
          title="Approve this request and let Claude review future tool permissions automatically for this session"
          componentId="approval.approve_auto_mode"
        >
          <CheckIcon className="mr-1 size-3.5" />
          Approve &amp; switch to auto mode
        </Button>
      )}
      {allowAllEdits && (
        <Button
          size="sm"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={submitAllowAllEdits}
          componentId="approval.approve_allow_edits"
        >
          <CheckIcon className="mr-1 size-3.5" />
          Accept & allow all edits
        </Button>
      )}
      {rememberTarget && (
        <Button
          size="sm"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={submitRemember}
          title={rememberTitle}
          data-testid="approval-card-remember"
          componentId="approval.approve_remember"
        >
          <CheckIcon className="mr-1 size-3.5" />
          Approve &amp; don't ask again for {rememberTarget}
        </Button>
      )}
    </>
  );
  const binaryButtons = (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button size="sm" onClick={() => submitBinary("accept")} componentId="approval.approve">
        <CheckIcon className="mr-1 size-3.5" />
        Approve
      </Button>
      {binaryExtras}
      <Button
        size="sm"
        variant="outline"
        onClick={() => submitBinary("decline")}
        componentId="approval.reject"
      >
        <XIcon className="mr-1 size-3.5" />
        Reject
      </Button>
    </div>
  );
  const codexExtras = execPolicyAmendment ? (
    <Button
      size="sm"
      variant="outline"
      onClick={() => submitExecPolicyAmendment(execPolicyAmendment)}
      componentId="approval.approve_command_remember"
    >
      <CheckIcon className="mr-1 size-3.5" />
      Approve and remember
    </Button>
  ) : null;
  const codexCommandButtons = (
    <div className="flex flex-wrap items-center gap-2 pt-1" data-testid="codex-command-actions">
      <Button
        size="sm"
        onClick={() => submitBinary("accept")}
        componentId="approval.approve_command"
      >
        <CheckIcon className="mr-1 size-3.5" />
        Approve
      </Button>
      {codexExtras}
      <Button size="sm" variant="outline" onClick={() => submitBinary("decline")}>
        <XIcon className="mr-1 size-3.5" />
        Reject
      </Button>
    </div>
  );

  const requesterLine = requester ? <SubagentRequesterLine {...requester} /> : null;

  if (status === "responded" && response) {
    if (aeCard)
      return <AeAnsweredQuestion card={aeCard} response={response} className={className} />;
    if (aeAsk) return <AeAnsweredAsk card={aeAsk} response={response} className={className} />;
    if (aeBrief)
      return <AeAnsweredBrief card={aeBrief} response={response} className={className} />;
    if (aeQueue)
      return <AeAnsweredQueue card={aeQueue} response={response} className={className} />;
    if (aeFinished)
      return <AeAnsweredFinished card={aeFinished} response={response} className={className} />;
    if (aeFixes)
      return <AeAnsweredFixes card={aeFixes} response={response} className={className} />;
    const autoResolved = response.action === "auto_resolved";
    const promptExpired = autoResolved && response.reason === "unanswered";
    const accepted = response.action === "accept";

    // Distinguish three responded sub-states:
    //   1. AskUserQuestion submitted → "Submitted" + summary
    //   2. Single option chosen → "Selected: <label>"
    //   3. Auto-resolved / generic accept / decline
    //
    // For AskUserQuestion the ``content`` IS the answers map
    // (flat ``{[question]: answer}``) — matches MCP's
    // ElicitResult.content shape.
    const submittedAnswers =
      accepted && isAskUserQuestion && response.content && Object.keys(response.content).length > 0
        ? response.content
        : null;
    const selectedAnswer =
      !isAskUserQuestion &&
      response.content &&
      typeof response.content[aeChoice?.name ?? "answer"] === "string"
        ? (response.content[aeChoice?.name ?? "answer"] as string)
        : null;
    // Plan rejections can carry the feedback the user typed into the
    // card; echo it on the responded pill so the chat shows WHY the
    // plan went back for revision.
    const planRejectionFeedback =
      isExitPlanMode &&
      response.action === "decline" &&
      typeof response.content?.feedback === "string" &&
      response.content.feedback
        ? response.content.feedback
        : null;

    // A decline with no feedback from a choice card's Dismiss or a question card's Cancel:
    // nothing was rejected, the card was only set aside.
    const plainDecline =
      response.action === "decline" &&
      !(typeof response.content?.feedback === "string" && response.content.feedback) &&
      !("reason" in response && response.reason);
    const aeTypedSaid = aeChoice ? aeTypedAnswered(elicitationId, response, aeChoice.typed) : null;
    if (aeChoice && aeChoiceParts && aeChoiceParts.question) {
      const choice = aeChoice.choices.find((c) => c.value === selectedAnswer);
      if (choice || plainDecline || aeTypedSaid) {
        return (
          <AeAnsweredLine
            icon={
              choice || (aeTypedSaid && accepted) ? (
                <CheckIcon className="size-4 text-success" />
              ) : (
                <InfoIcon className="size-4 text-muted-foreground" />
              )
            }
            question={aeChoiceParts.question}
            answer={
              aeTypedSaid ??
              (choice ? aeOptionLabel(choice.fullLabel).text : "Dismissed, no answer given")
            }
            reading={aeChoiceParts.reading}
            plainReading
            lead={requesterLine}
            tag={policyLabel}
            className={className}
          />
        );
      }
    }
    if (isExitPlanMode && (accepted || response.action === "decline") && !promptExpired) {
      return (
        <AeAnsweredLine
          icon={
            accepted ? (
              <CheckIcon className="size-4 text-success" />
            ) : (
              <XIcon className="size-4 text-destructive" />
            )
          }
          question="Go ahead with this plan?"
          answer={
            !accepted
              ? "Plan rejected"
              : acceptedAllEdits
                ? "Plan approved, auto mode"
                : "Plan approved"
          }
          reading={planMarkdown}
          readingLabel="Plan"
          lead={requesterLine}
          tag={policyLabel}
          className={className}
        >
          {planRejectionFeedback !== null && (
            <span className="text-sm italic" data-testid="plan-rejection-feedback">
              “{planRejectionFeedback}”
            </span>
          )}
        </AeAnsweredLine>
      );
    }
    if (isAskUserQuestion && submittedAnswers !== null) {
      return (
        <div
          data-testid="approval-card"
          data-state="responded"
          className={cn(
            "flex min-w-0 flex-col gap-1 rounded-lg border border-muted px-4 py-2",
            className,
          )}
        >
          {requesterLine}
          {Object.entries(submittedAnswers).map(([key, ans]) => {
            // A key is the question's id when it has one, else its text (as the form keys it).
            const asked = askPayload.questions.find((q) => (q.id ? q.id : q.question) === key);
            const parts = aeSplitReading(asked?.question ?? key);
            return (
              <AeAnsweredLine
                key={key}
                bare
                icon={<CheckIcon className="size-4 text-success" />}
                question={parts.question}
                answer={Array.isArray(ans) ? ans.join(", ") : String(ans)}
                reading={parts.reading}
              />
            );
          })}
        </div>
      );
    }
    if (isAskUserQuestion && plainDecline && askPayload.questions.length > 0) {
      return (
        <AeAnsweredLine
          icon={<InfoIcon className="size-4 text-muted-foreground" />}
          question={`${aeSplitReading(askPayload.questions[0]!.question).question}${
            askPayload.questions.length > 1 ? ` and ${askPayload.questions.length - 1} more` : ""
          }`}
          answer="Dismissed, no answer given"
          lead={requesterLine}
          tag={policyLabel}
          className={className}
        />
      );
    }

    let icon = <XIcon className="size-4 text-destructive" />;
    let label = isExitPlanMode ? "Plan rejected" : "Rejected";
    if (promptExpired) {
      // The server cleared the prompt because the hook stopped waiting
      // before anyone answered (a severed poll never re-parked, the ask
      // timed out). Nothing was decided, so say so and tell the user how
      // to get the agent moving again instead of implying an answer.
      icon = <ClockIcon className="size-4 text-muted-foreground" />;
      label = "Prompt expired";
    } else if (autoResolved) {
      // Verdict unknown here; explain the neutral pill.
      icon = (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="inline-flex" aria-label={AUTO_RESOLVED_DETAIL}>
              <InfoIcon className="size-4 text-muted-foreground" />
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-72">{AUTO_RESOLVED_DETAIL}</TooltipContent>
        </Tooltip>
      );
      label = "Resolved elsewhere";
    } else if (response.action === "cancel") {
      // Dismissed without deciding — neither approved nor rejected.
      icon = <InfoIcon className="size-4 text-muted-foreground" />;
      label = "Cancelled";
    } else if (aeCanExplainMore && aeIsExplainMore(response)) {
      icon = <InfoIcon className="size-4 text-muted-foreground" />;
      label = "Asked for more detail";
    } else if (submittedAnswers !== null) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = "Submitted";
    } else if (selectedAnswer !== null) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = `Selected: ${
        aeChoice?.choices.find((c) => c.value === selectedAnswer)?.fullLabel ?? selectedAnswer
      }`;
    } else if (acceptedWithExecPolicy) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = "Approved and remembered";
    } else if (acceptedAutoMode) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = "Approved · auto mode";
    } else if (acceptedAllEdits) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = isExitPlanMode ? "Plan approved · auto mode" : "Approved · auto-accepting edits";
    } else if (acceptedRemember) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = rememberTarget
        ? `Approved · won't ask again for ${rememberTarget}`
        : "Approved · won't ask again";
    } else if (acceptedCodexPersist === "session") {
      icon = <CheckIcon className="size-4 text-success" />;
      label = "Approved for this session";
    } else if (acceptedCodexPersist === "always") {
      icon = <CheckIcon className="size-4 text-success" />;
      label = "Always allowed";
    } else if (accepted) {
      icon = <CheckIcon className="size-4 text-success" />;
      label = isExitPlanMode ? "Plan approved" : "Approved";
    }

    // The gating message ("Claude wants to call **AskUserQuestion**") is
    // written in pending tense. On a question or plan card the ask has
    // already happened and the user answered it, so echoing it reads as
    // if the prompt were still outstanding — the answers below and the
    // verdict label already say what happened. The pending card omits it
    // for the same reason: purposeful content instead of the raw ask.
    const showGatingMessage =
      !isCodexCommandApproval &&
      !isAskUserQuestion &&
      !isExitPlanMode &&
      !(aeChoice && selectedAnswer !== null);
    const hasBody =
      requesterLine !== null ||
      showGatingMessage ||
      isCodexCommandApproval ||
      submittedAnswers !== null ||
      planRejectionFeedback !== null ||
      promptExpired;

    return (
      <Alert
        data-testid="approval-card"
        data-state="responded"
        className={cn("flex flex-col gap-1 border-muted", className)}
      >
        <AlertTitle className="flex items-center gap-2 text-ui">
          {icon}
          {label}
          {policyLabel && <span className="text-muted-foreground text-sm">· {policyLabel}</span>}
        </AlertTitle>
        {hasBody && (
          <AlertDescription className="flex flex-col gap-1 text-sm">
            {requesterLine}
            {isCodexCommandApproval ? (
              <>
                {codexCommand.reason && <span>{codexCommand.reason}</span>}
                <pre className="overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-sm whitespace-pre-wrap">
                  {codexCommand.command}
                </pre>
                {codexCommand.cwd && (
                  <span>
                    <span className="text-muted-foreground">cwd: </span>
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-sm">
                      {codexCommand.cwd}
                    </code>
                  </span>
                )}
              </>
            ) : showGatingMessage ? (
              <AeClampedMessage message={message} />
            ) : null}
            {submittedAnswers !== null && (
              <ul className="flex flex-col gap-0.5">
                {Object.entries(submittedAnswers).map(([q, ans]) => (
                  <li key={q} className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-muted-foreground">{aeSplitReading(q).question}</span>
                    <span className="font-medium">
                      {Array.isArray(ans) ? ans.join(", ") : String(ans)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {planRejectionFeedback !== null && (
              <span className="italic" data-testid="plan-rejection-feedback">
                “{planRejectionFeedback}”
              </span>
            )}
            {promptExpired && (
              <span className="text-muted-foreground" data-testid="prompt-expired-hint">
                Nobody answered before the agent stopped waiting. Send a message to continue.
              </span>
            )}
          </AlertDescription>
        )}
      </Alert>
    );
  }

  if (aeCard)
    return (
      <AeQuestionCard
        card={aeCard}
        onChoose={submitSchemaAnswers}
        className={className}
        revealRef={cardRef}
      />
    );
  if (aeAsk)
    return (
      <AeAskCard
        card={aeAsk}
        onChoose={submitSchemaAnswers}
        typed={aeTyped}
        className={className}
        revealRef={cardRef}
      />
    );
  if (aeBrief)
    return <AeBriefCard card={aeBrief} onChoose={submitSchemaAnswers} className={className} />;
  if (aeQueue)
    return <AeQueueCard card={aeQueue} onChoose={submitSchemaAnswers} className={className} />;
  if (aeFinished)
    return (
      <AeFinishedListCard card={aeFinished} onChoose={submitSchemaAnswers} className={className} />
    );
  if (aeFixes)
    return <AeFixListCard card={aeFixes} onChoose={submitSchemaAnswers} className={className} />;

  // AE: every approval, from any harness, leads with a plain-English line.
  const aeSummary =
    isAskUserQuestion ||
    isExitPlanMode ||
    isMultiChoice ||
    isSchemaForm ||
    aeChoice ||
    isExternalUrl ||
    slotsFull
      ? null
      : summarizeApproval({
          phase,
          contentPreview,
          codexCommand,
          message,
          policyName,
          url,
          requestedSchema,
          toolName,
          contentTruncated,
        });
  const aeApproveOnce = aeSummary
    ? aeSummary.risk === "destructive" || aeSummary.truncated === true
    : false;
  const permissionActions = aePermissionActions({
    kind: aeSummary?.kind ?? "command",
    approveOnce: aeApproveOnce,
    codexCommand: isCodexCommandApproval,
    hasExecPolicyAmendment: execPolicyAmendment !== null,
    codexPersistModes,
    allowAutoMode: Boolean(allowAutoMode),
    allowAllEdits: Boolean(allowAllEdits),
    rememberTarget,
    rememberNote: rememberTitle,
  });
  const noop = () => {};
  const tileHandlers: Record<string, () => void> = {
    approve_once: () => submitBinary("accept"),
    approve: () => submitBinary("accept"),
    codex_approve: () => submitBinary("accept"),
    session: () => submitCodexPersist("session"),
    always: () => submitCodexPersist("always"),
    auto_mode: submitAutoMode,
    allow_edits: submitAllowAllEdits,
    remember: submitRemember,
    codex_remember: () => execPolicyAmendment && submitExecPolicyAmendment(execPolicyAmendment),
  };
  if (aeSummary) {
    return (
      <AeApprovalSummary
        summary={aeSummary}
        policyLabel={policyLabel}
        onApprove={() => submitBinary("accept")}
        onReject={() => submitBinary("decline")}
        actions={permissionActions.tiles.map((t) => ({
          ...t,
          onClick: tileHandlers[t.key] ?? noop,
        }))}
        rejectComponentId={permissionActions.rejectComponentId}
        actionsTestId={
          isCodexCommandApproval && !aeApproveOnce ? "codex-command-actions" : undefined
        }
        revealRef={cardRef}
        extras={isCodexCommandApproval ? codexExtras : binaryExtras}
        hasMore={Boolean(
          allowAutoMode ||
          allowAllEdits ||
          rememberTarget ||
          codexPersistModes.length > 0 ||
          execPolicyAmendment,
        )}
        requester={requesterLine}
        className={className}
      />
    );
  }

  // Pending state.
  return (
    <Alert
      data-testid="approval-card"
      data-state="pending"
      className={cn("flex flex-col gap-2 py-3 px-4", className)}
    >
      {/* Alert is not a forwardRef component under React 18, so a marker inside it stands for the card. */}
      <span ref={cardRef} hidden />
      <AlertTitle className="flex items-center gap-2 text-ui">
        {isCodexCommandApproval ? (
          <TerminalIcon className="size-4 text-yellow-600 dark:text-yellow-400" />
        ) : isExitPlanMode ? (
          <ClipboardListIcon className="size-4 text-yellow-600 dark:text-yellow-400" />
        ) : (
          <MessageCircleQuestionMark className="size-4 text-yellow-600 dark:text-yellow-400" />
        )}
        {isCodexCommandApproval
          ? "Command approval"
          : isExitPlanMode
            ? "Plan review"
            : isAskUserQuestion
              ? askUserQuestionTitle
              : isMultiChoice
                ? "Choose an option"
                : aeChoice
                  ? "Question"
                  : "Approval required"}
        {policyLabel && !isAskUserQuestion && !isExitPlanMode && (
          <span className="text-muted-foreground text-sm">· {policyLabel}</span>
        )}
        {showPhase && !isMultiChoice && !isAskUserQuestion && !isExitPlanMode && (
          <span className="text-muted-foreground text-sm">({phase})</span>
        )}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {requesterLine}
        {isExitPlanMode ? (
          <ExitPlanModeReview
            plan={planMarkdown}
            onAcceptAuto={submitAllowAllEdits}
            onAccept={() => submitBinary("accept")}
            onReject={submitPlanRejection}
          />
        ) : isAskUserQuestion ? (
          <AskUserQuestionForm
            questions={askPayload.questions}
            onSubmit={submitAnswers}
            onReject={() => submitBinary("decline")}
            onExplainMore={
              aeCanExplainMore
                ? () => submit(elicitationId, "decline", { feedback: AE_EXPLAIN_MORE_FEEDBACK })
                : undefined
            }
          />
        ) : isCodexCommandApproval ? (
          <>
            <span>Codex wants to run this command.</span>
            {codexCommand.reason && <span className="text-foreground">{codexCommand.reason}</span>}
            <pre className="overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-sm text-foreground whitespace-pre-wrap">
              {codexCommand.command}
            </pre>
            {codexCommand.cwd && (
              <span className="text-sm">
                cwd:{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono">{codexCommand.cwd}</code>
              </span>
            )}
            {codexCommandButtons}
          </>
        ) : (
          <>
            {slotsFull ? (
              <AeSlotsFullBody
                slots={slotsFull}
                onApprove={() => submitBinary("accept")}
                onDecline={() => submitBinary("decline")}
              />
            ) : aeChoiceParts ? (
              <>
                {aeChoiceParts.server && (
                  <span className="text-xs text-muted-foreground" data-testid="approval-card-from">
                    From MCP server {aeChoiceParts.server}
                  </span>
                )}
                {aeChoiceParts.reading && <AeReadFirst reading={aeChoiceParts.reading} plain />}
                {aeChoiceParts.question && (
                  <p className="font-medium text-foreground">{aeChoiceParts.question}</p>
                )}
              </>
            ) : (
              <AeClampedMessage message={message} />
            )}
            {formattedPreview && (
              <AeApprovalPreview text={formattedPreview} fold={aeFoldsApprovalPreview(phase)} />
            )}
            {slotsFull ? null : isExternalUrl ? (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" asChild>
                  <a href={url!} target="_blank" rel="noopener noreferrer">
                    <ExternalLinkIcon className="mr-1 size-3.5" />
                    Open approval page
                  </a>
                </Button>
              </div>
            ) : aeChoice ? (
              <AeChoiceButtons
                field={{
                  ...aeChoice,
                  ...(aeChoiceParts?.descriptionInReading ? { description: "" } : {}),
                  // A title the card already shows is named by its question instead, which the
                  // tiles keep for screen readers only (2026-12-10).
                  ...(aeChoiceParts?.titleShown ? { title: aeChoiceParts.question } : {}),
                }}
                message={aeChoiceParts?.question ?? message}
                typed={aeTyped}
                pairShown={aeIsPairAllowCard(aeChoice, toolName) ? message : undefined}
                onChoose={submitSchemaAnswers}
                onReject={() => submitBinary("decline")}
              />
            ) : isSchemaForm ? (
              <ElicitationSchemaForm
                fields={schemaFormFields}
                onSubmit={submitSchemaAnswers}
                onReject={() => submitBinary("decline")}
              />
            ) : isMultiChoice ? (
              <div className="flex flex-wrap gap-2 pt-1" data-testid="approval-card-options">
                {optionLabels.map((optLabel, index) => (
                  <Button
                    key={optLabel}
                    size="sm"
                    variant="outline"
                    // A long answer shows its first clause and wraps inside the card, not past the screen.
                    className="h-auto min-h-7 max-w-full min-w-0 shrink justify-start py-0.5 text-left whitespace-normal"
                    title={optLabel}
                    aria-label={optLabel}
                    onClick={() => submitOption(optLabel)}
                  >
                    {shortOptionLabels[index]}
                  </Button>
                ))}
              </div>
            ) : (
              binaryButtons
            )}
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Render an elicitation ``RenderItem`` as an ``ApprovalCard``. The prop
 * mapping lives here, in one place, so the two callers stay in sync:
 * ``BlockRenderer`` (inline in the message stream) and ``ChatPage``'s
 * pinned tray (pending cards lifted above the composer). Pass ``onSubmit``
 * to route the verdict somewhere other than the active chat store.
 */
export function ElicitationCard({
  item,
  onSubmit,
  className,
}: {
  item: Extract<RenderItem, { kind: "elicitation" }>;
  onSubmit?: SubmitApprovalFn;
  className?: string;
}) {
  // A sub-agent's prompt is mirrored into its ancestors' streams with
  // ``targetSessionId`` naming the sub-agent that asked.
  const conversationId = useScopedConversationId();
  const requester =
    item.targetSessionId && conversationId && item.targetSessionId !== conversationId
      ? { sessionId: item.targetSessionId, ancestorSessionId: conversationId }
      : null;
  return (
    <ApprovalCard
      elicitationId={item.elicitationId}
      message={item.message}
      phase={item.phase}
      policyName={item.policyName}
      contentPreview={item.contentPreview}
      requestedSchema={item.requestedSchema}
      url={item.url}
      status={item.status}
      response={item.response}
      askUserQuestion={item.askUserQuestion}
      exitPlanMode={item.exitPlanMode}
      codexCommand={item.codexCommand}
      allowAllEdits={item.allowAllEdits}
      contentTruncated={item.contentTruncated}
      allowAutoMode={item.allowAutoMode}
      rememberScope={item.rememberScope}
      codexPersistModes={item.codexPersistModes}
      toolName={item.toolName}
      onSubmit={onSubmit}
      requester={requester}
      conversationId={conversationId}
      className={className}
    />
  );
}
