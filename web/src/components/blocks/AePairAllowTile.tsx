// "Send it, and always allow these two" (omnigent-ae, 2027-01-01): a tile of its own, full
// width, under "Send it" and "Do not send". It carries no number and no number key, so only a
// press on the tile itself can turn a pair on.

import { useId } from "react";
import { AePairLinkIcon } from "@/components/AePairLinkIcon";
import { AE_PAIR_ALLOW_DETAIL, AE_PAIR_ALLOW_VALUE } from "@/lib/aePairAllow";
import { AE_TILE_BASE } from "@/lib/aeTile";
import { cn } from "@/lib/utils";

export function AePairAllowTile({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const titleId = useId();
  const detailId = useId();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-labelledby={titleId}
      aria-describedby={detailId}
      data-testid="ae-pair-allow"
      className={cn(
        AE_TILE_BASE,
        "mt-[13px] w-full items-center px-2.5 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-60",
        "border-teal-500/45 bg-teal-500/9 hover:bg-teal-500/15 dark:border-teal-400/45 dark:bg-teal-400/9 dark:hover:bg-teal-400/15",
      )}
    >
      <AePairLinkIcon className="size-5" />
      <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
        <span id={titleId} className="leading-snug font-medium">
          {AE_PAIR_ALLOW_VALUE}
        </span>
        <span id={detailId} className="text-sm text-foreground/70 dark:text-muted-foreground">
          {AE_PAIR_ALLOW_DETAIL}
        </span>
      </span>
    </button>
  );
}
