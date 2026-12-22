// The track's grey "N handed off" pill: questions in the handoff chats this chat opened. Never
// amber: they are not this chat's to count.

import { AE_HANDED_OFF_TITLE } from "@/lib/aeFamilyHandedOff";
import { cn } from "@/lib/utils";

// Beside other pills it is the first to go: with blocks (48 px), "8 left", one pill (76 px) and
// this one (100 px) the row needs about 290 px, and about 380 px with two. Alone it stays, so a
// phone's 131 to 155 px track still names it.
const GONE = ["@max-[110px]:hidden", "@max-[290px]:hidden", "@max-[380px]:hidden"] as const;
const GONE_NO_RECORD = ["", "@max-[190px]:hidden", "@max-[275px]:hidden"] as const;

export function AeHandedOffPill({
  count,
  beside,
  record,
}: {
  count: number;
  /** How many other pills the track shows. */
  beside: 0 | 1 | 2;
  /** The track shows a progress record: its blocks and "N left" sit before the pills. */
  record: boolean;
}) {
  if (count === 0) return null;
  return (
    <span
      data-testid="ae-progress-handed-off"
      title={AE_HANDED_OFF_TITLE}
      className={cn(
        "min-w-0 shrink truncate rounded-full border border-foreground/30 px-2 text-[13px] leading-[18px] font-semibold text-foreground/75",
        // Above the progress line of a narrow track, as the other pills.
        record && "@max-[200px]:leading-[14px]",
        (record ? GONE : GONE_NO_RECORD)[beside],
      )}
    >
      {count} handed off
    </span>
  );
}
