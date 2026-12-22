// The "+N" chip of a nested handoff chat (omnigent-ae, 2026-12-21): it shows and hides the
// chat's open helpers without opening the chat. It sits before the title, where the row's hover
// controls never move it. The fold: lib/aeFamilyNested.ts.

import type { MouseEvent } from "react";
import { type AeNestedFold, aeNestedKey } from "@/lib/aeFamilyNested";
import { toggleAeFamilyFold } from "@/lib/aeFamilyTree";

export function AeNestedFoldChip({ id, fold }: { id: string; fold: AeNestedFold }) {
  const { count, folded, running } = fold;
  const waits = fold.waiting.count + fold.waiting.cards > 0;
  const helpers = `${count} helper${count === 1 ? "" : "s"}`;
  // The chip sits in the row's link: a click must not open the chat, or start a rename.
  const stop = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <button
      type="button"
      title={`${helpers}, click to ${folded ? "show" : "hide"}`}
      aria-label={
        `${folded ? "Show" : "Hide"} ${helpers}` +
        (waits ? ", one waits on you" : "") +
        (running ? ", one is running" : "")
      }
      // Not aria-expanded: an expanded control inside a row reveals the row's hover controls.
      data-folded={folded}
      data-testid="ae-nested-fold"
      // The tap target runs the row's full height on a phone, and 4px of the 6px gap at each side.
      className="relative mr-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-foreground/30 px-1.5 font-semibold text-[10px] text-foreground/80 leading-[15px] tabular-nums before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(event) => {
        stop(event);
        toggleAeFamilyFold(aeNestedKey(id), folded);
      }}
      onDoubleClick={stop}
      // The click follows from the key; the list's own row keys must not see it.
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
    >
      {running && (
        <span
          aria-hidden="true"
          data-testid="ae-nested-fold-running"
          className="size-2 animate-spin rounded-full border-[1.5px] border-current border-t-transparent motion-reduce:animate-none"
        />
      )}
      {folded ? "+" : "-"}
      {count}
    </button>
  );
}
