// A one-tap choice tile (omnigent-ae, 2026-12-01): looks like `AeOptionTile`, but it is a
// button that sends its answer at once. Used by choice cards and the plan card.

import { useOmnigentAnalytics } from "@/lib/analytics";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_TILE_BASE } from "@/lib/aeTile";
import { cn } from "@/lib/utils";

interface AeActionTileProps {
  label: string;
  description?: string;
  /** 1-based place among the tiles; a later change binds number keys to it. */
  index: number;
  disabled?: boolean;
  onClick: () => void;
  /** Analytics id, tracked on click like a Button's. */
  componentId?: string;
  title?: string;
  testId?: string;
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
}: AeActionTileProps) {
  const { trackClick } = useOmnigentAnalytics();
  const { text, recommended } = aeOptionLabel(label);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (componentId) trackClick(componentId, "button");
        onClick();
      }}
      title={title}
      aria-label={title}
      data-ae-choice-index={index}
      data-recommended={recommended ? "true" : "false"}
      data-component-id={componentId}
      data-testid={testId}
      className={cn(AE_TILE_BASE, "text-left disabled:cursor-not-allowed disabled:opacity-60")}
    >
      <span className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
        <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]">
          <span className="min-w-0 font-medium">{text}</span>
          {recommended && (
            <span className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary">
              Recommended
            </span>
          )}
        </span>
        {description && <span className="text-sm text-muted-foreground">{description}</span>}
      </span>
    </button>
  );
}
