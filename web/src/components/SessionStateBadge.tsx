// Sidebar status indicator. Approval surfaces as a pink speech-bubble marker so
// it reads at a glance; other states stay compact. Verbose copy
// (incl. the approval count) lives in the tooltip.

import { RunningDot } from "@/components/RunningDot";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SessionState } from "@/hooks/useSessionState";
import { cn } from "@/lib/utils";
import type { ReactElement } from "react";
import { CircleAlertIcon } from "lucide-react";
import { aeDescribeSessionState } from "@/components/AeSessionActivity";
import { isAeSessionState } from "@/lib/aeSessionActivity";
import { aeAwaitingTooltip } from "@/lib/aeAwaiting";
import { AeAwaitingMarker } from "@/components/AeAwaitingMarker";

export interface SessionStateBadgeProps {
  state: SessionState;
}

interface Visual {
  kind: SessionState["kind"];
  ariaLabel: string;
  tooltip: string;
  render: () => ReactElement;
  /** Where the tooltip opens; left unless set. */
  side?: "top" | "left";
  /** Icon-only, so its meaning lives in the tooltip: take keyboard focus to open it. */
  focusable?: boolean;
}

function describe(state: SessionState): Visual {
  if (isAeSessionState(state)) return aeDescribeSessionState(state);
  switch (state.kind) {
    case "awaiting": {
      const tooltip = aeAwaitingTooltip(state.count, state.cards);
      return {
        kind: state.kind,
        ariaLabel: tooltip,
        tooltip,
        render: () => <AeAwaitingMarker />,
        // Above the bubble (the mockup's spot): on hover a lead's bubble sits left
        // of the row actions, too far in for a left tooltip, which then flipped
        // right over the actions.
        side: "top",
        focusable: true,
      };
    }
    case "running":
      return {
        kind: state.kind,
        ariaLabel: "Session running",
        tooltip: "Session running",
        render: () => <RunningDot className="size-3" />,
      };
    case "starting":
      // Same spinner as running — the session is coming up, not yet working.
      return {
        kind: state.kind,
        ariaLabel: "Session starting up",
        tooltip: "Session starting up",
        render: () => <RunningDot className="size-3" />,
      };
    case "error":
      return {
        kind: state.kind,
        ariaLabel: "Latest message is an error",
        tooltip: "Latest message is an error",
        render: () => (
          <CircleAlertIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />
        ),
      };
    case "disconnected":
      return {
        kind: state.kind,
        ariaLabel: "Host disconnected",
        tooltip: "Host disconnected",
        render: () => (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full border border-muted-foreground"
          />
        ),
      };
    case "unseen":
      // Solid brand-pink dot — distinguished from the running indicator,
      // which is a grey spinner.
      return {
        kind: state.kind,
        ariaLabel: "New messages",
        tooltip: "New messages",
        render: () => <Dot tone="bg-brand-accent" />,
      };
  }
}

function Dot({ tone }: { tone: string }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone)} />;
}

export function SessionStateBadge({ state }: SessionStateBadgeProps) {
  const visual = describe(state);
  return (
    // Plain words, nothing to reach into: no grace area, so the row's own card can open
    // again as soon as the pointer moves back onto the row.
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <span
          data-testid="session-state-badge"
          data-state={visual.kind}
          role="img"
          aria-label={visual.ariaLabel}
          // The awaiting bubble carries no words, so Tab reaches it and its
          // tooltip opens on focus (review round 1, 2026-12-10).
          tabIndex={visual.focusable ? 0 : undefined}
          className={cn(
            "inline-flex h-5 shrink-0 items-center justify-center",
            visual.focusable &&
              "rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          {visual.render()}
        </span>
      </TooltipTrigger>
      {/* Opens left: the badge sits at the right edge of the narrow
          sidebar, so a right-opening tooltip would overflow the panel. */}
      <TooltipContent side={visual.side ?? "left"}>{visual.tooltip}</TooltipContent>
    </Tooltip>
  );
}
