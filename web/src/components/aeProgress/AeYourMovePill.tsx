// A chat with nothing waiting of its own shows only this pill when other chats wait on the user
// (omnigent-ae, 2026-12-10): "Your move · N" with a chevron, opening the tray at the inbox.

import { forwardRef } from "react";
import { AE_ICON_CHEVRON_DOWN } from "@/lib/aeAgentsIcons";
import { AE_ICON_CHEVRON_UP } from "@/lib/aeActionDockIcons";
import { AE_PROGRESS_WARN_TEXT, aeYourMoveTitle } from "@/lib/aeProgress";
import { AeTablerSvg } from "@/lib/aeTablerIcon";
import { cn } from "@/lib/utils";

export const AeYourMovePill = forwardRef<
  HTMLButtonElement,
  {
    count: number;
    open: boolean;
    controls?: string;
    onClick: () => void;
    /** The track holds the row's free width, so the pill takes only its own. */
    besideTrack?: boolean;
  }
>(function AeYourMovePill({ count, open, controls, onClick, besideTrack }, ref) {
  if (count <= 0) return null;
  return (
    <span className={cn("order-first flex min-w-0 items-center", !besideTrack && "flex-1")}>
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onClick}
        className={cn(
          "inline-flex h-6 min-w-0 shrink cursor-pointer items-center gap-1 rounded-full border border-warning pr-1 pl-2 text-[13px] leading-none font-semibold whitespace-nowrap outline-hidden hover:bg-warning/10 focus-visible:ring-2 focus-visible:ring-ring",
          AE_PROGRESS_WARN_TEXT,
        )}
        data-testid="ae-your-move-pill"
      >
        <span className="truncate">{aeYourMoveTitle(count)}</span>
        <AeTablerSvg
          node={open ? AE_ICON_CHEVRON_DOWN : AE_ICON_CHEVRON_UP}
          className="size-3.5 shrink-0"
        />
      </button>
    </span>
  );
});
