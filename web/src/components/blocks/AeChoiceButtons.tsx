// AE: one tile per choice for a single-choice form prompt. Detection and
// labels live in `@/lib/aeChoiceButtons`; the card passes `onChoose` the same
// submit path the schema form uses, and `onReject` its own decline.
// 2026-12-01: tiles that fill the width, and one quiet Dismiss when no choice declines.

import { useId, useRef, useState } from "react";
import { useAeArmed } from "@/hooks/useAeArmed";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { Button } from "@/components/ui/button";
import { aeChoiceRepeatsMessage, type AeChoiceField } from "@/lib/aeChoiceButtons";
import { cn } from "@/lib/utils";
import { AeActionTile } from "./AeActionTile";
import { aeTileGridClass } from "./AeOptionTile";

export function AeChoiceButtons({
  field,
  message,
  onChoose,
  onReject,
}: {
  field: AeChoiceField;
  /** The question the card shows; a legend that only repeats its end is hidden (kept for screen readers). */
  message?: string;
  onChoose: (content: Record<string, string>) => void;
  onReject: () => void;
}) {
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const descId = useId();
  const once = (fn: () => void) => () => {
    if (sent) return;
    setSent(true);
    fn();
  };
  const rootRef = useRef<HTMLFieldSetElement>(null);
  const isArmed = useAeArmed(rootRef);
  useAeCardKeyRegistration({
    kind: "choice",
    root: () => rootRef.current,
    armed: isArmed,
    escape: () => {
      if (sent || !field.needsReject) return false;
      once(onReject)();
      return true;
    },
  });
  return (
    <fieldset
      ref={rootRef}
      className="flex min-w-0 flex-col gap-2 border-0 p-0 pt-1"
      data-testid="approval-card-choices"
      aria-describedby={field.description ? descId : undefined}
    >
      {field.title && (
        <legend
          className={cn(
            "p-0 font-medium text-foreground",
            aeChoiceRepeatsMessage(field, message) && "sr-only",
          )}
        >
          {field.title}
        </legend>
      )}
      {field.description && (
        <span id={descId} className="text-sm">
          {field.description}
        </span>
      )}
      <div className="@container/askq min-w-0">
        <div className={aeTileGridClass(field.choices.length)}>
          {field.choices.map((choice, index) => (
            <AeActionTile
              key={choice.value}
              index={index + 1}
              keyHint={index < 4 ? index + 1 : undefined}
              label={choice.label}
              title={choice.fullLabel}
              disabled={sent}
              onClick={once(() => onChoose({ [field.name]: choice.value }))}
            />
          ))}
        </div>
      </div>
      {field.needsReject && (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" disabled={sent} onClick={once(onReject)}>
            Dismiss
          </Button>
        </div>
      )}
    </fieldset>
  );
}
