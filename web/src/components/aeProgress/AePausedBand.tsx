// The paused band (omnigent-ae, needs-levels vote 3A, 2026-12-10): a pop-up in this chat holds
// it until answered, so the tray's Waiting on you list opens with a pink band naming each
// pop-up, above the cards the chat keeps working past. The pop-up's own card stays in the chat
// just above the dock; the band's Jump brings it into view.

import { AeAwaitingMarker } from "@/components/AeAwaitingMarker";
import type { AeDockQuestion } from "@/lib/aeActionDock";
import { AE_AWAITING_PINK_TEXT, AE_AWAITING_TITLE } from "@/lib/aeAwaiting";
import { aeJumpToQuestion } from "@/lib/aeJumpToCard";
import { cn } from "@/lib/utils";

/** The tray list's caption type: 11px capitals, the mockup's `.cap`. */
export const AE_TRAY_CAPTION = "text-[11px] font-normal tracking-[0.08em] uppercase";
// Pink tint over the tray, the mockup's popbg, 2px pink above and the tray's edge below. The
// tray's scroller clips 8px outside the list, so the band reaches that far each side.
const BAND =
  "-mx-2 mt-1 border-t-2 border-b border-brand-accent border-b-border bg-[#fdf2f7] px-2 pt-2 pb-2.5 dark:bg-[#3d2733]";
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";

export function AePausedBand({ popups }: { popups: readonly AeDockQuestion[] }) {
  if (popups.length === 0) return null;
  return (
    <div className={BAND} data-testid="ae-paused-band">
      <h3 className={cn(AE_TRAY_CAPTION, "flex items-center gap-1.5", AE_AWAITING_PINK_TEXT)}>
        <AeAwaitingMarker level="paused" className="scale-80" />
        {/* One run of text, so a phone wraps it as a line, not as two columns. */}
        <span className="min-w-0">
          {AE_AWAITING_TITLE.paused}{" "}
          <span className="text-[12px] tracking-normal text-muted-foreground normal-case">
            · the chat waits for this
          </span>
        </span>
      </h3>
      <ul>
        {popups.map((popup) => (
          <li
            key={popup.key}
            className="mt-1.5 flex items-baseline gap-3 text-[13.5px] leading-snug text-foreground"
            data-testid="ae-paused-popup"
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{popup.text}</span>
            <button type="button" className={JUMP} onClick={() => aeJumpToQuestion(popup.anchor)}>
              Jump to it ›
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
