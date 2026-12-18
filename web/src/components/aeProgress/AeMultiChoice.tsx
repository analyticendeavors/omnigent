// A question card's choices when its asker set multi_select (omnigent-ae, 2026-12-18): tick
// any of them, then Send sends the picked labels joined by commas, in the asker's order.
import { useState } from "react";
import { AE_BADGE, AE_BTN, AE_BTN_MAIN, AE_TILE } from "@/lib/aeButtonLook";
import { aeTileColumns } from "@/lib/aeChoiceLook";
import { cn } from "@/lib/utils";

/** The picked labels, in the order the asker gave them, joined by commas. */
export function aeMultiAnswer(choices: readonly string[], picked: ReadonlySet<number>): string {
  return choices.filter((_, index) => picked.has(index)).join(", ");
}

const TICKED =
  "border-primary bg-primary/[0.12] ring-1 ring-primary hover:bg-primary/[0.18] dark:border-primary dark:bg-primary/[0.16] dark:hover:bg-primary/[0.22]";

function Box({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "mt-px inline-flex size-[17px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px]",
        on
          ? "border-primary bg-primary text-primary-foreground"
          : "border-foreground/55 bg-background dark:border-[#9097a3] dark:bg-[#1b1e24]",
      )}
    >
      {on && (
        <svg
          viewBox="0 0 16 16"
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
        >
          <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

export function AeMultiChoice({
  choices,
  details,
  recommended,
  busy,
  onSend,
}: {
  choices: string[];
  details: string[];
  recommended: number | null;
  busy: boolean;
  onSend: (answer: string) => void;
}) {
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const toggle = (index: number) => {
    const next = new Set(picked);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setPicked(next);
  };
  const answer = aeMultiAnswer(choices, picked);
  const badge = (index: number) =>
    index === recommended ? (
      <span className={AE_BADGE} data-testid="ae-q-recommended">
        Recommended
      </span>
    ) : null;
  const detail = (index: number) =>
    details[index] ? (
      <span
        className="mt-px block text-xs leading-[1.3] font-normal text-muted-foreground dark:text-[#b3b8c1]"
        data-testid="ae-q-choice-detail"
      >
        {details[index]}
      </span>
    ) : null;

  return (
    <div className="mt-1.5 mb-2" data-testid="ae-q-multi">
      <div
        className={cn("grid grid-cols-1 gap-2", aeTileColumns(choices.length, false))}
        role="group"
        aria-label="Tick any"
      >
        {choices.map((choice, index) => {
          const on = picked.has(index);
          return (
            <button
              // oxlint-disable-next-line no-array-index-key -- the card's own order, never reordered; labels may repeat
              key={index}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={busy}
              className={cn(AE_TILE, on && TICKED, "flex items-start gap-2 max-md:min-h-11")}
              onClick={() => toggle(index)}
              data-testid="ae-q-choice"
            >
              <Box on={on} />
              <span className="min-w-0">
                <b className="block text-[13px] font-semibold">
                  {choice}
                  {badge(index)}
                </b>
                {detail(index)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-[12.5px] text-muted-foreground" aria-live="polite">
          {picked.size === 0 ? "Tick any, then Send" : `${picked.size} of ${choices.length} picked`}
        </span>
        <button
          type="button"
          className={cn(AE_BTN, AE_BTN_MAIN)}
          disabled={busy || picked.size === 0}
          onClick={() => onSend(answer)}
          data-testid="ae-q-multi-send"
        >
          Send{picked.size > 0 ? ` ${picked.size}` : ""}
        </button>
      </div>
    </div>
  );
}
