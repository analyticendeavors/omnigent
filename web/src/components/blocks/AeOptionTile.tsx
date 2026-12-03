// One choice of a question pop-up as a tile (omnigent-ae, 2026-11-30). The name and summary line
// are the native input's own <label>, so keyboard and screen reader behaviour are the input's.
// 2026-12-02: a choice with details gets a "Details" button beside that label and a panel below
// it. Both sit outside the label (a button inside a label is invalid), so neither selects.
// 2026-12-02: the Recommended tag and the Details button share a bottom row of the tile, so the
// name gets the whole text width; tiles in a grid row stretch to one height.

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type InputHTMLAttributes, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_KEY_CHIP, AE_TILE_CHECKED } from "@/lib/aeTile";
import { cn } from "@/lib/utils";
import { AeOptionDetails } from "./AeOptionDetails";

/** Columns follow the card's width: 3 or 6 choices go three across when wide; 2, 4 or more two. */
export function aeTileGridClass(count: number): string {
  return cn(
    "grid grid-cols-1 gap-2",
    // Side by side, every row is as tall as the tallest tile; one column (a phone) and any open
    // Details panel keep each tile at its own height.
    "@md/askq:auto-rows-fr @md/askq:has-[[aria-expanded=true]]:auto-rows-auto",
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
  /** The number key of this tile (1 to 4): a chip in the top-right corner on desktop, announced to readers. */
  keyHint?: number;
}

export function AeOptionTile({
  label,
  description,
  details,
  openOnPick = false,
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
  const inputRef = useRef<HTMLInputElement>(null);
  // The name a screen reader read before the tag left the label: name, tag, summary.
  const labelledBy = [nameId, recommended && tagId, description && summaryId]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      data-recommended={recommended ? "true" : "false"}
      // Only a checked tile looks selected; a recommended one is told apart by its tag.
      className={`relative flex h-full min-h-11 min-w-0 flex-col rounded-lg border bg-muted/40 text-ui text-foreground hover:bg-muted ${AE_TILE_CHECKED}`}
    >
      <label
        htmlFor={input.id}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 px-3 py-2.5"
      >
        <input
          {...input}
          ref={inputRef}
          // The Recommended tag sits outside the label, so the name is built from its parts.
          aria-labelledby={labelledBy}
          aria-describedby={description ? summaryId : undefined}
          aria-keyshortcuts={keyHint ? String(keyHint) : undefined}
          onChange={(event) => {
            input.onChange?.(event);
            if (openOnPick && details && event.target.checked) setOpen(true);
          }}
          className="mt-1 size-[13px] shrink-0"
        />
        <span
          className={cn(
            "flex min-w-0 flex-col items-start [overflow-wrap:anywhere]",
            keyHint && "@md/askq:[@media(pointer:fine)]:pr-7",
          )}
        >
          <span id={nameId} className="min-w-0 font-medium">
            {text}
          </span>
          {description && (
            <span id={summaryId} className="text-sm text-muted-foreground">
              {description}
            </span>
          )}
        </span>
      </label>
      {keyHint && (
        <kbd
          aria-hidden="true"
          className={cn(AE_KEY_CHIP, "pointer-events-none absolute top-2.5 right-3")}
        >
          {keyHint}
        </kbd>
      )}
      {(recommended || details) && (
        // Level with the text (radio 13px + gap-2 + px-3), not the radio. It starts where the
        // summary ends; the Details button's 44px hit area reaches down into the bottom padding,
        // never up over the text. A click on the tag or the empty part picks, like the label.
        <div
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest("button")) inputRef.current?.click();
          }}
          className={cn(
            "-mt-2.5 cursor-pointer flex-wrap items-start justify-between gap-x-2 pr-2 pb-3 pl-[calc(0.75rem+13px+0.5rem)]",
            "flex",
          )}
        >
          {recommended && (
            <span
              id={tagId}
              className="mt-[13px] rounded-full border border-primary px-2 text-[11.5px] leading-[18px] whitespace-nowrap text-primary"
            >
              Recommended
            </span>
          )}
          {details && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`Details for ${text}`}
              data-testid="ask-user-question-option-details-toggle"
              onClick={() => setOpen((was) => !was)}
              className="-mb-3 ml-auto flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Details
              <ChevronDownIcon
                className={cn("size-4 transition-transform", open && "rotate-180")}
              />
            </button>
          )}
        </div>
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
