// The "Needs response" marker (omnigent-ae, needs-levels vote 1A, 2026-12-10): a 20px speech
// bubble at one of two levels. Paused (a pop-up holds the chat): solid brand pink with a white
// "!". Waiting (cards only, the chat keeps working): an amber outline. Shape and colour both
// differ, so the levels read in grey too. The words stay in the tooltip and aria-label, on
// SessionStateBadge's wrapper. Its 20px (size-5) is AE_AWAITING_MARKER_W in aeLeadRowSlots.ts.

import { AE_AWAITING_AMBER, type AeAwaitingLevel } from "@/lib/aeAwaiting";
import { cn } from "@/lib/utils";

/** lucide's MessageCircle outline, filled for the paused level. */
const BUBBLE = "M7.9 20A9 9 0 1 0 4 16.1L2 22Z";

export function AeAwaitingMarker({
  level,
  className,
}: {
  level: AeAwaitingLevel;
  className?: string;
}) {
  const paused = level === "paused";
  return (
    <span
      aria-hidden
      data-testid="ae-awaiting-marker"
      data-level={level}
      className={cn(
        "relative inline-flex size-5 shrink-0 items-center justify-center",
        paused ? "text-brand-accent" : AE_AWAITING_AMBER,
        className,
      )}
    >
      {/* `!` sizes: the phone sidebar sets every glyph to 16px (index.css). */}
      <svg viewBox="0 0 24 24" className="block size-5!">
        <path
          d={BUBBLE}
          fill={paused ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth={paused ? 1.5 : 2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {paused && (
        <b className="absolute inset-x-0 top-0.5 text-center font-black text-[12px] text-white leading-[14px]">
          !
        </b>
      )}
    </span>
  );
}
