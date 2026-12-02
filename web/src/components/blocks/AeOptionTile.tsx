// One choice of a question pop-up as a tile (omnigent-ae, 2026-11-30). The name and summary line
// are the native input's own <label>, so keyboard and screen reader behaviour are the input's.
// 2026-12-02: a choice with details gets a "Details" button beside that label and a panel below
// it. Both sit outside the label (a button inside a label is invalid), so neither selects.

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type InputHTMLAttributes, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_TILE_CHECKED } from "@/lib/aeTile";
import { cn } from "@/lib/utils";
import { AeOptionDetails } from "./AeOptionDetails";

/** Columns follow the card's width: 3 or 6 choices go three across when wide; 2, 4 or more two. */
export function aeTileGridClass(count: number, opts?: { details?: boolean }): string {
  return cn(
    "grid grid-cols-1 gap-2",
    // An opened tile must not stretch its neighbour.
    opts?.details && "items-start",
    (count === 2 || count >= 4) && "@md/askq:grid-cols-2",
    (count === 3 || count === 6) && "@xl/askq:grid-cols-3",
  );
}

interface AeOptionTileProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  /** The one summary line. */
  description?: string;
  /** Markdown under the "Details" button; no button without it. */
  details?: string;
  /** Picking the choice opens its details (a single-select question). */
  openOnPick?: boolean;
  /** A "Send this answer" button inside the tile while it is checked (a one-question form). */
  onSend?: () => void;
  /** The answer already went: the Send button looks off and keeps focus (aria-disabled). */
  sendDisabled?: boolean;
}

export function AeOptionTile({
  label,
  description,
  details,
  openOnPick = false,
  onSend,
  sendDisabled,
  ...input
}: AeOptionTileProps) {
  const { text, recommended } = aeOptionLabel(label);
  const [open, setOpen] = useState(false);
  // Generated: the input id carries the question text, with spaces a reference cannot hold.
  const panelId = useId();
  const summaryId = useId();
  return (
    <div
      data-recommended={recommended ? "true" : "false"}
      // Only a checked tile looks selected; a recommended one is told apart by its tag.
      className={`relative flex min-h-11 min-w-0 flex-col rounded-lg border bg-muted/40 text-ui text-foreground hover:bg-muted ${AE_TILE_CHECKED}`}
    >
      <label
        htmlFor={input.id}
        className="flex min-w-0 cursor-pointer items-start gap-2 px-3 py-2.5"
      >
        <input
          {...input}
          aria-describedby={description ? summaryId : undefined}
          onChange={(event) => {
            input.onChange?.(event);
            if (openOnPick && details && event.target.checked) setOpen(true);
          }}
          // Level with the name, which a tall name row centres.
          className={cn("shrink-0", details ? "mt-[9px]" : "mt-1")}
        />
        <span className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
          <span
            className={cn(
              "flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]",
              // Room for the Details button, which sits over this row's right end.
              details && "min-h-9 pr-[5.75rem]",
            )}
          >
            <span className="min-w-0 font-medium">{text}</span>
            {recommended && (
              <span className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary">
                Recommended
              </span>
            )}
          </span>
          {description && (
            <span id={summaryId} className="text-sm text-muted-foreground">
              {description}
            </span>
          )}
        </span>
      </label>
      {details && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`Details for ${text}`}
          data-testid="ask-user-question-option-details-toggle"
          onClick={() => setOpen((was) => !was)}
          className="absolute top-0 right-0 flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Details
          <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      )}
      {details && open && <AeOptionDetails id={panelId} details={details} />}
      {onSend && input.checked && (
        <div className="px-3 pb-3">
          <Button
            type="button"
            onClick={onSend}
            aria-disabled={sendDisabled || undefined}
            aria-label={`Send this answer: ${text}`}
            data-testid="ask-user-question-send"
            className="min-h-11 w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            componentId="question.send"
          >
            <CheckIcon className="mr-1 size-4" />
            Send this answer
          </Button>
        </div>
      )}
    </div>
  );
}
