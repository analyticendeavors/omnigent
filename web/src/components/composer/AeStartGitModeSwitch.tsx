import { useRef } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AE_GIT_MODE_HINTS,
  AE_GIT_MODE_LABELS,
  AE_GIT_MODE_SHORT_LABELS,
  AE_GIT_MODES,
  type AeGitMode,
} from "@/lib/aeGitMode";
import { AE_GIT_MODE_ICONS } from "@/lib/aeGitModeIcons";
import { useAeStartStripFit } from "@/lib/aeStartStripFit";
import { cn } from "@/lib/utils";

/**
 * How the chat about to start merges, on the New session folder strip (omnigent-ae,
 * 2026-12-31). A running chat sets it on its Git chip instead. As the strip narrows the
 * unpicked modes, then all three, drop to icons (`aeStartStripFit`).
 */
export function AeStartGitModeSwitch({
  mode,
  onPick,
  disabled,
}: {
  mode: AeGitMode;
  onPick: (mode: AeGitMode) => void;
  disabled: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const segments = useRef(new Map<AeGitMode, HTMLButtonElement | null>());
  useAeStartStripFit(rootRef, mode);
  return (
    <TooltipProvider>
      <div
        ref={rootRef}
        className="group/ae-start-mode ml-auto flex shrink-0 items-center gap-2 text-xs leading-4"
        data-testid="ae-start-git-mode"
      >
        <span
          aria-hidden
          className="text-foreground/60 group-data-[tier=icons]/ae-start-mode:hidden group-data-[tier=picked]/ae-start-mode:hidden max-md:hidden"
        >
          Merges
        </span>
        <div
          role="radiogroup"
          aria-label="Git mode for the new chat"
          aria-disabled={disabled || undefined}
          className="flex gap-0.5 rounded-lg bg-black/[0.07] p-px md:p-0.5 dark:bg-black/[0.28]"
        >
          {AE_GIT_MODES.map((option, index) => {
            const picked = option === mode;
            const { Icon, tint } = AE_GIT_MODE_ICONS[option];
            return (
              <Tooltip key={option}>
                <TooltipTrigger asChild>
                  <button
                    ref={(element) => {
                      segments.current.set(option, element);
                    }}
                    type="button"
                    role="radio"
                    aria-label={AE_GIT_MODE_LABELS[option]}
                    aria-checked={picked}
                    tabIndex={picked ? 0 : -1}
                    disabled={disabled}
                    onClick={() => onPick(option)}
                    onKeyDown={(event) => {
                      const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
                      const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
                      if (!forward && !backward) return;
                      event.preventDefault();
                      const count = AE_GIT_MODES.length;
                      const next = AE_GIT_MODES[(index + (forward ? 1 : -1) + count) % count];
                      onPick(next);
                      segments.current.get(next)?.focus();
                    }}
                    className={cn(
                      "flex h-6 cursor-pointer items-center justify-center gap-[5px] rounded-md px-[9px] whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 md:h-[22px]",
                      picked
                        ? "bg-background text-foreground shadow-sm dark:bg-white/[0.14] dark:shadow-none"
                        : "text-foreground/70 enabled:hover:bg-foreground/5 enabled:hover:text-foreground",
                    )}
                    data-testid={`ae-start-git-mode-${option}`}
                  >
                    <Icon className={cn("size-[13px] shrink-0", tint)} aria-hidden />
                    <span
                      className={cn(
                        "group-data-[tier=icons]/ae-start-mode:hidden",
                        !picked && "group-data-[tier=picked]/ae-start-mode:hidden",
                      )}
                    >
                      {AE_GIT_MODE_SHORT_LABELS[option]}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  collisionPadding={8}
                  className="flex-col items-start gap-0.5 text-xs"
                  data-testid={`ae-start-git-mode-hint-${option}`}
                >
                  <span className="font-semibold">{AE_GIT_MODE_LABELS[option]}</span>
                  <span>{AE_GIT_MODE_HINTS[option]}</span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>
    </TooltipProvider>
  );
}
