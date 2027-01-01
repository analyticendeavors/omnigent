// AE: one tile per choice for a single-choice form prompt. Detection and
// labels live in `@/lib/aeChoiceButtons`; the card passes `onChoose` the same
// submit path the schema form uses, and `onReject` its own decline.
// 2026-12-01: tiles that fill the width, and one quiet Dismiss when no choice declines.

import { useId, useRef, useState } from "react";
import { useAeArmed } from "@/hooks/useAeArmed";
import { useAeCardKeyRegistration } from "@/hooks/useAeCardKeys";
import { Button } from "@/components/ui/button";
import { aeChoiceRepeatsMessage, type AeChoiceField } from "@/lib/aeChoiceButtons";
import type { AeTypedSend } from "@/lib/aeTypedAnswer";
import { cn } from "@/lib/utils";
import { AeActionTile } from "./AeActionTile";
import { AePairAllowTile } from "./AePairAllowTile";
import { aeTileGridClass } from "./AeOptionTile";
import { AeTypedAnswerRow } from "./AeTypedAnswerRow";

export function AeChoiceButtons({
  field,
  message,
  onChoose,
  onReject,
  typed,
  pairShown,
}: {
  field: AeChoiceField;
  /** The question the card shows; a legend that only repeats its end is hidden (kept for screen readers). */
  message?: string;
  onChoose: (content: Record<string, string>, meta?: Record<string, unknown>) => void;
  onReject: () => void;
  /** The reply box for the owner's own words; left out where the card cannot take them. */
  typed?: AeTypedSend;
  /**
   * Set on the Send card whose last choice also lets the two chats write freely: that one is its
   * own tile. Holds the exact message the card was given, which that tile sends back so the server
   * can tell the press was for the prompt still waiting.
   */
  pairShown?: string;
}) {
  const pairAllow = pairShown !== undefined;
  const tiles = pairAllow ? field.choices.slice(0, -1) : field.choices;
  // One tap only: a double tap must not post the verdict twice.
  const [sent, setSent] = useState(false);
  const descId = useId();
  const titleId = useId();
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
  // Dismiss rides the label line when the label shows; a hidden label leaves it its own row.
  const dismissOnLegend = Boolean(
    field.needsReject && field.title && !aeChoiceRepeatsMessage(field, message),
  );
  const dismiss = (
    <Button size="sm" variant="ghost" className="shrink-0" disabled={sent} onClick={once(onReject)}>
      Dismiss
    </Button>
  );
  return (
    <fieldset
      ref={rootRef}
      className="flex min-w-0 flex-col gap-2 border-0 p-0 pt-1"
      data-testid="approval-card-choices"
      aria-describedby={field.description ? descId : undefined}
      aria-labelledby={dismissOnLegend ? titleId : undefined}
    >
      {field.title && (
        <legend
          className={cn(
            "p-0 font-medium text-foreground",
            dismissOnLegend && "flex w-full items-center justify-between gap-2",
            aeChoiceRepeatsMessage(field, message) && "sr-only",
          )}
        >
          {dismissOnLegend ? (
            <>
              <span id={titleId} className="min-w-0">
                {field.title}
              </span>
              {dismiss}
            </>
          ) : (
            field.title
          )}
        </legend>
      )}
      {field.description && (
        <span id={descId} className="text-sm">
          {field.description}
        </span>
      )}
      <div className="@container/askq min-w-0">
        <div className={aeTileGridClass(tiles.length)}>
          {tiles.map((choice, index) => (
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
        {pairAllow && (
          <AePairAllowTile
            disabled={sent}
            onClick={once(() =>
              onChoose({ [field.name]: field.choices.at(-1)!.value }, { ae_pair_shown: pairShown }),
            )}
          />
        )}
      </div>
      {typed && (
        <AeTypedAnswerRow
          mode={typed.mode}
          draft={typed.draft}
          disabled={sent}
          onSend={(w) => once(() => typed.onSend(w))()}
        />
      )}
      {field.needsReject && !dismissOnLegend && <div className="flex justify-end">{dismiss}</div>}
    </fieldset>
  );
}
