// A one-tap choice tile (omnigent-ae, 2026-12-01): looks like `AeOptionTile`, but it is a
// button that sends its answer at once. Used by choice cards and the plan card.
// 2026-12-03: a long description is clamped to two lines, with a Details toggle only when the
// text is really cut. The toggle is a sibling of the send button (no nested interactive
// elements), so it never sends; the rest of the tile does.

import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { useAeSummaryClamp } from "@/hooks/useAeSummaryClamp";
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
          "text-left disabled:cursor-not-allowed disabled:opacity-60",
          pressed && "cursor-not-allowed border-primary bg-primary/5 ring-1 ring-primary",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 flex-col items-start [overflow-wrap:anywhere]",
            keyHint && "flex-1 self-stretch",
            keyHint && "@md/askq:[@media(pointer:fine)]:pr-7",
          )}
        >
          <span
            className={cn(
              "flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]",
              // Room on this line for the Details toggle (and the key chip beside it).
              cut && "min-h-[38px] pr-[5.25rem]",
              cut && keyHint && "@md/askq:[@media(pointer:fine)]:pr-[7.5rem]",
            )}
          >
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
              )}
            >
              {description}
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
      {cut && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={descId}
          aria-label={`Details for ${text}`}
          data-testid="ask-user-question-option-details-toggle"
          onClick={() => setOpen((was) => !was)}
          className={cn(
            "absolute top-0 right-1 flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            keyHint && "@md/askq:[@media(pointer:fine)]:right-9",
          )}
        >
          Details
          <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      )}
    </div>
  );
}
