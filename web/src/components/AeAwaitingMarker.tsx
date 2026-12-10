// The "Needs response" marker (omnigent-ae, 2026-12-10): a 20px round speech bubble
// in the brand pink, in place of the 104px "Needs response" pill, so a waiting chat
// keeps most of its title in the narrow sidebar. The count and wording stay in the
// tooltip and aria-label (aeAwaitingTooltip), on SessionStateBadge's wrapper. Its
// 20px (size-5) is AE_AWAITING_MARKER_W in aeLeadRowSlots.ts, which rows reserve.

import { MessageCircleIcon } from "lucide-react";

export function AeAwaitingMarker() {
  return (
    <span
      aria-hidden
      data-testid="ae-awaiting-marker"
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-accent/20 text-brand-accent"
    >
      {/* `!`: the phone sidebar sets every glyph to 16px (index.css), which would
          crowd the 20px circle; the bubble keeps 12px everywhere. */}
      <MessageCircleIcon className="size-3!" strokeWidth={2.6} />
    </span>
  );
}
