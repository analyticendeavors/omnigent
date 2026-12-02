// Plan-review body rendered inside `ApprovalCard` when the gated tool
// is Claude Code's built-in ExitPlanMode (claude-native sessions).
//
// Mirrors Claude's native plan-approval dialog:
//
//   1. "Yes, auto mode" — approve the plan AND switch the
//      session into `auto` mode (the server echoes a `setMode`
//      permission update on the verdict), so the plan executes without
//      per-tool prompts.
//   2. "Yes, ask before each edit" — approve the plan; the server
//      pins the session to the prompting `default` mode so every
//      edit prompts.
//   3. "Change the plan" — reveals a textarea; the typed feedback
//      rides on `content.feedback` and the server forwards it to
//      Claude as the deny `message`, so Claude stays in plan mode and
//      revises toward it.
//
// The plan markdown renders through the same secure Streamdown stack
// as assistant chat bubbles, so file paths and file links a plan names
// open in the FileViewer just as they do in a message.

// 2026-12-01: the plan sits in the capped "Read first" box and the three answers are tiles,
// so the choices stay in view under a long plan.

import { XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { Button } from "@/components/ui/button";
import { AeActionTile } from "./AeActionTile";
import { AeReadFirst } from "./AeReadFirst";
import { aeTileGridClass } from "./AeOptionTile";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";
import { Textarea } from "@/components/ui/textarea";

interface ExitPlanModeReviewProps {
  /** Plan markdown from the ExitPlanMode tool_input, e.g. `"# Plan\n…"`. */
  plan: string;
  /** Approve AND switch the session into Claude's `auto` mode. */
  onAcceptAuto: () => void;
  /** Approve; the session is pinned to `default` mode (prompts per edit). */
  onAccept: () => void;
  /** Reject; `feedback` is the user's typed revision guidance (`""` when none). */
  onReject: (feedback: string) => void;
}

export function ExitPlanModeReview({
  plan,
  onAcceptAuto,
  onAccept,
  onReject,
}: ExitPlanModeReviewProps) {
  const [rejecting, setRejecting] = useState(false);
  const [feedback, setFeedback] = useState("");
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const once = (fn: () => void) => () => {
    if (sent) return;
    setSent(true);
    fn();
  };

  const rootRef = useRef<HTMLDivElement>(null);
  // A digit only focuses tile n; Esc closes the feedback box (there is no other dismiss).
  useAeCardKeyRegistration({
    kind: "plan",
    root: () => rootRef.current,
    escape: () => {
      if (!rejecting) return false;
      setRejecting(false);
      return true;
    },
  });

  return (
    <div ref={rootRef} className="flex flex-col gap-2" data-testid="exit-plan-mode-review">
      <AeReadFirst reading={plan} tall label="Plan">
        <FilePathAwareMessageResponse>{plan}</FilePathAwareMessageResponse>
      </AeReadFirst>
      {rejecting ? (
        <div className="flex flex-col gap-2 pt-1" data-testid="exit-plan-mode-feedback">
          <Textarea
            autoFocus
            placeholder="What should change about the plan? (optional)"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="min-h-20 text-ui"
            componentId="plan.feedback"
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => onReject(feedback)} componentId="plan.reject">
              <XIcon className="mr-1 size-3.5" />
              Reject plan
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="font-medium text-foreground">Go ahead with this plan?</p>
          <div className="@container/askq min-w-0">
            <div className={aeTileGridClass(3)}>
              <AeActionTile
                index={1}
                label="Yes, auto mode"
                description="Claude edits files without asking each time."
                disabled={sent}
                onClick={once(onAcceptAuto)}
                componentId="plan.accept_auto"
              />
              <AeActionTile
                index={2}
                label="Yes, ask before each edit"
                description="You approve every file change."
                disabled={sent}
                onClick={once(onAccept)}
                componentId="plan.accept_manual"
              />
              <AeActionTile
                index={3}
                label="Change the plan"
                description="Opens a box to say what should change."
                disabled={sent}
                onClick={() => setRejecting(true)}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
