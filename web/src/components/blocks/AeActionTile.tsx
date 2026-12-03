// A one-tap choice tile (omnigent-ae, 2026-12-01): looks like `AeOptionTile`, but it is a
// button that sends its answer at once. Used by choice cards and the plan card.

import { useId } from "react";
import { useOmnigentAnalytics } from "@/lib/analytics";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_KEY_CHIP, AE_TILE_BASE } from "@/lib/aeTile";
import { cn } from "@/lib/utils";

interface AeActionTileProps {
  label: string;
  description?: string;
  /** 1-based place among the tiles; the `data-ae-choice-index` it sets is read only by question and choice cards (permission and plan cards take no digit). */
  index: number;
  disabled?: boolean;
  onClick: () => void;
  /** Analytics id, tracked on click like a Button's. */
  componentId?: string;
  title?: string;
  testId?: string;
  /** Draw the label whole: no "(recommended)" pill, for a label built from outside text. */
  plainLabel?: boolean;
  /** The tapped tile after its answer went: keeps focus (aria-disabled, not disabled) and a checked look. */
  pressed?: boolean;
  /** The button's accessible name when the visible text would also read out the summary. */
  ariaLabel?: string;
  /** Draw the Recommended tag in a bottom row of the tile (a question form's tiles), not beside the name. */
  tagBelow?: boolean;
  /** A question form's tile: shows its number key in the top-right corner (desktop) and announces it. */
  keyHint?: number;
}

export function AeActionTile({
  label,
  description,
  index,
  disabled,
  onClick,
  componentId,
  title,
  testId,
  plainLabel,
  pressed,
  ariaLabel,
  tagBelow,
  keyHint,
}: AeActionTileProps) {
  const { trackClick } = useOmnigentAnalytics();
  const descId = useId();
  const { text, recommended } = plainLabel
    ? { text: label, recommended: false }
    : aeOptionLabel(label);
  return (
    <button
      type="button"
      disabled={disabled}
      aria-disabled={pressed ? true : undefined}
      onClick={() => {
        if (pressed) return;
        if (componentId) trackClick(componentId, "button");
        onClick();
      }}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-describedby={description ? descId : undefined}
      aria-keyshortcuts={keyHint ? String(keyHint) : undefined}
      data-ae-choice-index={index}
      data-recommended={recommended ? "true" : "false"}
      data-component-id={componentId}
      data-testid={testId}
      className={cn(
        AE_TILE_BASE,
        "relative px-2.5 py-1.5",
        "text-left disabled:cursor-not-allowed disabled:opacity-60",
        pressed && "cursor-not-allowed border-primary bg-primary/5 ring-1 ring-primary",
      )}
    >
      <span
        className={cn(
          "flex min-w-0 flex-col items-start [overflow-wrap:anywhere]",
          (tagBelow || keyHint) && "flex-1 self-stretch",
          keyHint && "@md/askq:[@media(pointer:fine)]:pr-7",
        )}
      >
        <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]">
          <span className="min-w-0 leading-snug font-medium">{text}</span>
          {recommended && !tagBelow && (
            <span className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary">
              Recommended
            </span>
          )}
        </span>
        {description && (
          <span id={descId} className="text-[13px] leading-snug text-muted-foreground">
            {description}
          </span>
        )}
        {recommended && tagBelow && (
          <span
            className={cn(
              "mt-auto flex min-h-8 items-center justify-between gap-2 pt-1 self-stretch",
            )}
          >
            <span className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary">
              Recommended
            </span>
          </span>
        )}
      </span>
      {keyHint && (
        <kbd
          aria-hidden="true"
          className={cn(AE_KEY_CHIP, "pointer-events-none absolute top-1.5 right-2.5")}
        >
          {keyHint}
        </kbd>
      )}
    </button>
  );
}
