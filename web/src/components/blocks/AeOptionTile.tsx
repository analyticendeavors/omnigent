// One choice of a question pop-up as a tile (omnigent-ae, 2026-11-30). The name and summary line
// are the native input's own <label>, so keyboard and screen reader behaviour are the input's.
// 2026-12-02: a choice with details gets a "Details" button beside that label and a panel below
// it. Both sit outside the label (a button inside a label is invalid), so neither selects.
// 2026-12-03: the Recommended tag is a pill on the title line and the Details button sits in the
// tile's top-right, on the summary's line, so no tile carries a row of its own for them. Tiles
// are as tall as their text; only tiles side by side in a row match heights (the grid does that,
// through the default stretch). A long summary with no line break is clamped to two lines and
// gets a Details toggle only when the text is really cut.

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type InputHTMLAttributes, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAeSummaryClamp } from "@/hooks/useAeSummaryClamp";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { AE_KEY_CHIP, AE_TILE_CHECKED } from "@/lib/aeTile";
import { cn } from "@/lib/utils";
import { AeOptionDetails } from "./AeOptionDetails";

/** Columns follow the card's width: 3 or 6 choices go three across when wide; 2, 4 or more two. */
export function aeTileGridClass(count: number): string {
  // Equal row heights only where tiles really sit side by side: at the breakpoint that opens the
  // second column (two, four or more choices) or the third (three choices). In one column each
  // tile keeps its own height. An open Details panel also releases the row.
  const sideBySide =
    count === 3
      ? "@xl/askq:auto-rows-fr @xl/askq:has-[[aria-expanded=true]]:auto-rows-auto"
      : count >= 2 && "@md/askq:auto-rows-fr @md/askq:has-[[aria-expanded=true]]:auto-rows-auto";
  return cn(
    "grid grid-cols-1 gap-2",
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
  /** The number key of this tile (1 to 4): a chip in the top-right corner on desktop, announced to readers. */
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
  // A summary with no Details of its own is clamped to two lines; `cut` says it overflowed.
  const clampable = !!description && !details;
  const clamped = clampable && !open;
  const { ref: summaryRef, cut } = useAeSummaryClamp(clampable, open, description);
  const toggle = !!details || cut;
  const controls = details ? panelId : summaryId;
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
          className={cn("size-[13px] shrink-0", toggle ? "mt-2.5" : "mt-1")}
        />
        <span className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
          <span
            data-testid="ask-user-question-option-title"
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2",
              // Room on this line for the Details toggle (and the key chip beside it).
              toggle && "min-h-[34px] pr-[5.25rem]",
              keyHint &&
                (toggle
                  ? "@md/askq:[@media(pointer:fine)]:pr-[7.5rem]"
                  : "@md/askq:[@media(pointer:fine)]:pr-7"),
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
              className={cn("text-sm text-muted-foreground", clamped && "line-clamp-2")}
            >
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
      {toggle && (
        // Outside the label (a button inside a label is invalid), so it never picks. It sits on
        // the title line, left of the key chip; its 44px hit area runs into the tile's padding.
        <button
          type="button"
          aria-expanded={open}
          aria-controls={controls}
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
