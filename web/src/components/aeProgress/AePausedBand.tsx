// The paused band (omnigent-ae, needs-levels vote 3A, 2026-12-10): a pop-up in this chat holds
// it until answered, so the tray's Waiting on you list opens with a pink band holding each
// pop-up, above the cards the chat keeps working past. The open tray covers the pop-up's card in
// the chat, so the band draws the same card, answered in place (2026-12-16). Both copies read one
// store block: answering either answers both. A prompt with no block in the store (a Codex
// question) keeps its one line and Jump.

import { AeAwaitingMarker } from "@/components/AeAwaitingMarker";
import { ElicitationCard } from "@/components/blocks/ApprovalCard";
import type { AeDockQuestion } from "@/lib/aeActionDock";
import { AE_AWAITING_PINK_TEXT, AE_AWAITING_TITLE } from "@/lib/aeAwaiting";
import { aeJumpToQuestion } from "@/lib/aeJumpToCard";
import type { ElicitationBlock } from "@/lib/blocks";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chatStore";

/** The tray list's caption type: 11px capitals, the mockup's `.cap`. */
export const AE_TRAY_CAPTION = "text-[11px] font-normal tracking-[0.08em] uppercase";
// Pink tint over the tray, the mockup's popbg, 2px pink above and the tray's edge below. The
// tray's scroller clips 8px outside the list, so the band reaches that far each side.
const BAND =
  "-mx-2 mt-1 border-t-2 border-b border-brand-accent border-b-border bg-[#fdf2f7] px-2 pt-2 pb-2.5 dark:bg-[#3d2733]";
const JUMP =
  "shrink-0 cursor-pointer whitespace-nowrap text-[13px] text-link hover:underline focus-visible:underline focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";

function PausedPopup({ popup }: { popup: AeDockQuestion }) {
  const block = useChatStore((s) =>
    s.blocks.find(
      (b): b is ElicitationBlock => b.type === "elicitation" && b.elicitationId === popup.anchor,
    ),
  );
  if (block) {
    return (
      <li className="mt-1.5" data-testid="ae-paused-popup">
        <ElicitationCard
          item={{ ...block, kind: "elicitation", itemId: block.ctx.itemId }}
          className="border-0 bg-transparent p-0 data-[risk=destructive]:border data-[risk=destructive]:px-3 data-[risk=destructive]:py-2"
        />
      </li>
    );
  }
  return (
    <li
      className="mt-1.5 flex items-baseline gap-3 text-[13.5px] leading-snug text-foreground"
      data-testid="ae-paused-popup"
    >
      <span className="min-w-0 flex-1 wrap-anywhere">{popup.text}</span>
      <button type="button" className={JUMP} onClick={() => aeJumpToQuestion(popup.anchor)}>
        Jump to it ›
      </button>
    </li>
  );
}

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
          <PausedPopup key={popup.key} popup={popup} />
        ))}
      </ul>
    </div>
  );
}
