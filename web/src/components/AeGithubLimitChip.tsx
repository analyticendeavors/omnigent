// The session header's GitHub limit badge (omnigent-ae, 2026-12-22): "50%" in
// amber beside the slots chip, on every session and on the phone, only while the
// server says the hourly limit will not last to its refill (red once it is
// empty). A tap opens the numbers in place: a tooltip never shows on a phone.
//
// Why the header: on 2026-12-22 the limit ran out unseen and merges stopped; the
// owner picked this place over the sidebar, the Admin Center and a banner.

import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { aeGithubLimitText, aeGithubPercent, useAeGithubLimit } from "@/lib/aeGithubLimit";
import { cn } from "@/lib/utils";

/** GitHub's cat as an outline; lucide dropped its brand icons. */
function GithubOutlineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}

export function AeGithubLimitChip() {
  const state = useAeGithubLimit();
  if (!state) return null;
  const percent = aeGithubPercent(state);
  const empty = percent === 100;
  const title = empty ? "GitHub limit used up" : `GitHub limit ${percent}% used`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="ae-github-limit-chip"
          aria-label={`${title}; show details`}
          title={title}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-semibold tabular-nums max-md:h-11 max-md:border-0 max-md:px-2",
            empty
              ? "border-destructive/40 text-destructive"
              : "border-amber-500/60 text-amber-700 dark:text-amber-400",
          )}
        >
          <GithubOutlineIcon className="size-3.5 max-md:size-4" />
          <span>{percent}%</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="max-w-[calc(100vw-1rem)]">
        <PopoverHeader>
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverDescription>{aeGithubLimitText(state)}</PopoverDescription>
        </PopoverHeader>
        <p className="text-xs text-muted-foreground tabular-nums">
          {state.used.toLocaleString()} of {state.limit.toLocaleString()} calls used this hour,
          shared by every chat.
        </p>
      </PopoverContent>
    </Popover>
  );
}
