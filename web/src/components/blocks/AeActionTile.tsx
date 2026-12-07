// A one-tap choice tile (omnigent-ae, 2026-12-01): looks like `AeOptionTile`, but it is a
// button that sends its answer at once. Used by choice cards and the plan card.
// 2026-12-03: a long description is clamped to two lines, with a Details toggle only when the
// text is really cut. The toggle is a sibling of the send button (no nested interactive
// elements), so it never sends; the rest of the tile does.
// 2026-12-04: the toggle is a bare chevron in the tile's bottom-right corner, next to the clamped
// text's own ellipsis. The number chip is gone; the number key is still announced.

import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { useAeSummaryClamp } from "@/hooks/useAeSummaryClamp";
import { useOmnigentAnalytics } from "@/lib/analytics";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_TILE_BASE } from "@/lib/aeTile";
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
  /** A question form's tile: announces its number key; no chip is drawn. */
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
  keyHint,
}: AeActionTileProps) {
  const { trackClick } = useOmnigentAnalytics();
  const descId = useId();
  const { text, recommended } = plainLabel
    ? { text: label, recommended: false }
    : aeOptionLabel(label);
  const [open, setOpen] = useState(false);
  const { ref: descRef, cut } = useAeSummaryClamp(!!description, open, description);
  return (
    <div className="relative flex min-w-0">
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
          "relative flex-1 px-2.5 py-1.5",
          // A label alone sits centred in the tile's 44px minimum, not pinned to its top edge.
          !description && "items-center",
          "text-left disabled:cursor-not-allowed disabled:opacity-60",
          pressed && "cursor-not-allowed border-primary bg-primary/5 ring-1 ring-primary",
        )}
      >
        <span className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
          <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]">
            <span className="min-w-0 leading-snug font-medium">{text}</span>
            {recommended && (
              <span className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary">
                Recommended
              </span>
            )}
          </span>
          {description && (
            <span
              id={descId}
              ref={descRef}
              className={cn(
                "text-[13px] leading-snug text-muted-foreground",
                !open && "line-clamp-2",
                // Clear of the corner chevron, and tall enough with the bottom padding
                // (38 + 6 px) that its 44px hit box never reaches up into the title line.
                cut && "min-h-[38px] pr-8",
              )}
            >
              {description}
            </span>
          )}
        </span>
      </button>
      {cut && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={descId}
          aria-label={`Details for ${text}`}
          data-testid="ask-user-question-option-details-toggle"
          onClick={() => setOpen((was) => !was)}
          className="absolute right-1 bottom-0 flex min-h-11 min-w-11 cursor-pointer items-end justify-end rounded-lg pr-1.5 pb-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      )}
    </div>
  );
}
