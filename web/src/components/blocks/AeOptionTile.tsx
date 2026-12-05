// One choice of a question pop-up as a tile (omnigent-ae, 2026-11-30). The name and summary line
// are the native input's own <label>, so keyboard and screen reader behaviour are the input's.
// 2026-12-02: a choice with details gets a "Details" button beside that label and a panel below
// it. Both sit outside the label (a button inside a label is invalid), so neither selects.
// 2026-12-03: the Recommended tag is a pill on the title line and the Details button sits in the
// tile's top-right, on the summary's line, so no tile carries a row of its own for them. Tiles
// are as tall as their text; only tiles side by side in a row match heights (the grid does that,
// through the default stretch). A long summary with no line break is clamped to two lines and
// gets a Details toggle only when the text is really cut.
// 2026-12-04: the toggle is a bare chevron in the tile's bottom-right corner, with an ellipsis
// beside it when the summary itself shows none (the hidden text is the details). Every summary
// is clamped to two lines while closed. The number chip is gone; the number keys still work and
// are still announced. The title line keeps the tile's full width.

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type InputHTMLAttributes, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAeSummaryClamp } from "@/hooks/useAeSummaryClamp";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_TILE_CHECKED } from "@/lib/aeTile";
import { cn } from "@/lib/utils";
import { AeOptionDetails } from "./AeOptionDetails";

/** Columns follow the card's width: 3 or 6 choices go three across when wide; 2, 4 or more two. */
export function aeTileGridClass(count: number): string {
  // Equal row heights only where tiles really sit side by side: at the breakpoint that opens the
  // second column (two, four or more choices) or the third (three choices). In one column each
  // tile keeps its own height. An open toggle releases the rows and stops the stretch, so the
  // corner chevrons of the closed tiles beside it stay under their own text.
  const sideBySide =
    count === 3
      ? "@xl/askq:auto-rows-fr @xl/askq:has-[[aria-expanded=true]]:auto-rows-auto"
      : count >= 2 && "@md/askq:auto-rows-fr @md/askq:has-[[aria-expanded=true]]:auto-rows-auto";
  return cn(
    "grid grid-cols-1 gap-2 has-[[aria-expanded=true]]:items-start",
    sideBySide,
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
  /** A "Send this answer" button inside the tile while it is checked (a one-question form). */
  onSend?: () => void;
  /** The answer already went: the Send button looks off and keeps focus (aria-disabled). */
  sendDisabled?: boolean;
  /** The number key of this tile (1 to 4), announced to readers; no chip is drawn. */
  keyHint?: number;
}

export function AeOptionTile({
  label,
  description,
  details,
  onSend,
  sendDisabled,
  keyHint,
  ...input
}: AeOptionTileProps) {
  const { text, recommended } = aeOptionLabel(label);
  const [open, setOpen] = useState(false);
  // Generated: the input id carries the question text, with spaces a reference cannot hold.
  const panelId = useId();
  const summaryId = useId();
  const tagId = useId();
  const nameId = useId();
  // Every summary is clamped to two lines while closed; `cut` says it overflowed.
  const clamped = !!description && !open;
  const { ref: summaryRef, cut } = useAeSummaryClamp(!!description, open, description);
  const toggle = !!details || cut;
  const controls = details ? panelId : summaryId;
  // Hidden text the summary's own ellipsis does not already show: the details.
  const dots = !open && !!details && !cut;
  // The name a screen reader read before the tag left the label: name, tag, summary.
  const labelledBy = [nameId, recommended && tagId, description && summaryId]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      data-recommended={recommended ? "true" : "false"}
      // Only a checked tile looks selected; a recommended one is told apart by its tag.
      className={`relative flex min-h-11 min-w-0 flex-col rounded-lg border bg-muted/40 text-ui text-foreground hover:bg-muted ${AE_TILE_CHECKED}`}
    >
      <div className="relative flex min-w-0 flex-1 flex-col">
        <label
          htmlFor={input.id}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 px-3 py-2.5"
        >
          <input
            {...input}
            // The Recommended tag sits outside the name span, so the name is built from its parts.
            aria-labelledby={labelledBy}
            aria-describedby={description ? summaryId : undefined}
            aria-keyshortcuts={keyHint ? String(keyHint) : undefined}
            className="mt-1 size-[13px] shrink-0"
          />
          <span className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
            <span
              data-testid="ask-user-question-option-title"
              className={cn(
                "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5",
                // With no summary the title is the last line: keep it clear of the chevron.
                toggle && !description && "pr-8",
              )}
            >
              <span id={nameId} className="min-w-0 font-medium">
                {text}
              </span>
              {recommended && (
                <span
                  id={tagId}
                  className="rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary"
                >
                  Recommended
                </span>
              )}
            </span>
            {description && (
              <span
                id={summaryId}
                ref={summaryRef}
                className={cn(
                  "text-sm text-muted-foreground",
                  clamped && "line-clamp-2",
                  // Clear of the chevron, and tall enough with the bottom padding (34 + 10 px)
                  // that its 44px hit box never reaches up into the title line.
                  toggle && "min-h-[34px] pr-8",
                )}
              >
                {description}
              </span>
            )}
          </span>
        </label>
        {toggle && (
          // Outside the label (a button inside a label is invalid), so it never picks. It sits in
          // the bottom-right corner, on the summary's last line; its 44px hit area runs into the
          // tile's padding.
          <button
            type="button"
            aria-expanded={open}
            aria-controls={controls}
            aria-label={`Details for ${text}`}
            data-testid="ask-user-question-option-details-toggle"
            onClick={() => setOpen((was) => !was)}
            className="absolute right-1 bottom-0 flex min-h-11 min-w-11 cursor-pointer items-end justify-end gap-0.5 rounded-lg pr-2 pb-3 text-sm leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {dots && <span aria-hidden="true">…</span>}
            <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
          </button>
        )}
      </div>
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
