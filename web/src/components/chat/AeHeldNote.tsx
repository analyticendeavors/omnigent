// The line under a message the server saved (omnigent-ae, 2026-12-17). It stands where the
// bubble's time and buttons go, at the same height, so nothing moves when the message goes in.
import { CheckIcon } from "lucide-react";
import { AE_HELD_NOTE, AE_HELD_NOTE_START, type AeHeldState } from "@/lib/aeHeldNote";
import { useAeStartCardOn } from "@/lib/aeStartCard";

export function AeHeldNote({ state }: { state: AeHeldState }) {
  const swap = useAeStartCardOn() === true;
  return (
    <p
      className="flex items-center justify-end gap-1.5 py-1 text-right text-[12.5px] leading-4 text-[color-mix(in_oklch,var(--brand-accent)_85%,black)] dark:text-[color-mix(in_oklch,var(--brand-accent)_75%,white)]"
      data-testid="ae-held-note"
    >
      <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {swap && state === "held" ? AE_HELD_NOTE_START : AE_HELD_NOTE[state]}
    </p>
  );
}
