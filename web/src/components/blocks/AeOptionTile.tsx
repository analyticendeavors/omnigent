// One choice of a question pop-up as a tile (omnigent-ae, 2026-11-30). The tile is the
// native input's own <label>, so keyboard and screen reader behaviour are the input's.

import type { InputHTMLAttributes } from "react";
import { aeOptionLabel } from "@/lib/aeReadFirst";
import { cn } from "@/lib/utils";

/** Columns follow the card's width: 3 or 6 choices go three across when wide; 2, 4 or more two. */
export function aeTileGridClass(count: number): string {
  return cn(
    "grid grid-cols-1 gap-2",
    (count === 2 || count >= 4) && "@md/askq:grid-cols-2",
    (count === 3 || count === 6) && "@xl/askq:grid-cols-3",
  );
}

interface AeOptionTileProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  description?: string;
}

export function AeOptionTile({ label, description, ...input }: AeOptionTileProps) {
  const { text, recommended } = aeOptionLabel(label);
  return (
    <label
      htmlFor={input.id}
      data-recommended={recommended ? "true" : "false"}
      // Only a checked tile looks selected; a recommended one is told apart by its tag.
      className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-ui text-foreground hover:bg-muted has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary"
    >
      <input {...input} className="mt-1 shrink-0" />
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
    </label>
  );
}
