import { useState, type ReactNode } from "react";
import {
  ChevronDownIcon,
  CircleHelpIcon,
  GitMergeIcon,
  RocketIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AE_GIT_MODE_CHILD_NOTE,
  AE_GIT_MODE_FOOTER,
  AE_GIT_MODE_HINTS,
  AE_GIT_MODE_LABELS,
  AE_GIT_MODE_TITLE,
  AE_GIT_MODES,
  AE_SPLIT_HALF_CLASS,
  useAeGitMode,
  useSetAeGitMode,
  type AeGitMode,
} from "@/lib/aeGitMode";
import { cn } from "@/lib/utils";
import { AeChatYeses } from "./AeChatYeses";

/** Each mode's icon and its tint, so the closed chip shows the state without words. */
const MODE_ICON: Record<AeGitMode, { Icon: LucideIcon; tint: string; menuTint: string }> = {
  ask: { Icon: CircleHelpIcon, tint: "text-muted-foreground", menuTint: "text-muted-foreground" },
  ready: {
    Icon: GitMergeIcon,
    tint: "text-emerald-600 dark:text-emerald-400",
    // The menu row tints every svg muted; `!` keeps the mode's own colour.
    menuTint: "text-emerald-600! dark:text-emerald-400!",
  },
  main: {
    Icon: RocketIcon,
    tint: "text-violet-600 dark:text-violet-400",
    menuTint: "text-violet-600! dark:text-violet-400!",
  },
};

function GitModeHalf({ sessionId }: { sessionId: string }) {
  const query = useAeGitMode(sessionId);
  const setMode = useSetAeGitMode();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const state = query.data ?? null;
  const readError = query.error instanceof Error ? query.error.message : null;
  const isChild = state?.leadId != null;
  const busy = setMode.isPending;
  const { Icon, tint } = state
    ? MODE_ICON[state.mode]
    : { Icon: TriangleAlertIcon, tint: "text-amber-600 dark:text-amber-400" };
  const words = state ? AE_GIT_MODE_LABELS[state.mode] : "not available";

  const choose = (next: string) => {
    if (!state || isChild || busy) return;
    if (next === state.mode) {
      setOpen(false);
      return;
    }
    setFailure(null);
    setMode.mutate(
      { sessionId, mode: next as AeGitMode },
      {
        onSuccess: () => setOpen(false),
        onError: (error) => setFailure(error instanceof Error ? error.message : String(error)),
      },
    );
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFailure(null);
        // A helper's mode follows its lead, which may have changed since the last read.
        if (next) void query.refetch();
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex cursor-pointer items-center gap-0.5 bg-transparent text-foreground transition-colors",
            AE_SPLIT_HALF_CLASS,
          )}
          aria-label={`${AE_GIT_MODE_TITLE}: ${words}${isChild ? " (the lead's)" : ""}`}
          aria-busy={busy || undefined}
          data-testid="composer-git-mode-chip"
          data-git-mode={state?.mode ?? "unknown"}
        >
          <Icon className={cn("size-3.5 shrink-0", tint)} aria-hidden />
          <ChevronDownIcon className="size-4 shrink-0 opacity-60" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[19rem] max-w-[calc(100vw-2rem)] whitespace-normal"
        data-testid="composer-git-mode-menu"
      >
        <div className="px-2 py-1 text-xs text-muted-foreground">{AE_GIT_MODE_TITLE}</div>
        {readError && (
          <p
            className="px-2 py-1 text-xs text-destructive"
            role="alert"
            data-testid="composer-git-mode-read-error"
          >
            {readError}
          </p>
        )}
        {state && (
          <DropdownMenuRadioGroup value={state.mode} onValueChange={choose}>
            {AE_GIT_MODES.map((mode) => {
              const item = MODE_ICON[mode];
              return (
                <DropdownMenuRadioItem
                  key={mode}
                  value={mode}
                  disabled={isChild || busy}
                  onSelect={(event) => event.preventDefault()}
                  className="items-start gap-2 py-1.5 whitespace-normal"
                  data-testid={`composer-git-mode-option-${mode}`}
                >
                  <item.Icon className={cn("mt-0.5 size-3.5", item.menuTint)} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-ui">{AE_GIT_MODE_LABELS[mode]}</span>
                    <span
                      className="mt-px block text-xs leading-snug text-muted-foreground"
                      data-testid={`composer-git-mode-hint-${mode}`}
                    >
                      {AE_GIT_MODE_HINTS[mode]}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        )}
        {isChild && (
          <p
            className="mx-0.5 mt-1 rounded-md bg-muted/60 px-2 py-1.5 text-xs leading-snug text-muted-foreground"
            data-testid="composer-git-mode-child-note"
          >
            {AE_GIT_MODE_CHILD_NOTE}
          </p>
        )}
        {failure && (
          <p
            className="px-2 py-1.5 text-xs leading-snug text-destructive"
            role="alert"
            data-testid="composer-git-mode-error"
          >
            {failure}
          </p>
        )}
        <AeChatYeses sessionId={sessionId} />
        <div
          className="mx-0.5 mt-1.5 flex gap-1.5 border-t border-border px-1.5 pt-2 pb-0.5 text-xs leading-snug text-muted-foreground"
          data-testid="composer-git-mode-footer"
        >
          <ShieldAlertIcon
            className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden
          />
          <span>{AE_GIT_MODE_FOOTER}</span>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The permission chip and the chat's Git mode as one split pill: the permission word and its
 * menu on the left, the Git mode icon and its menu on the right. Hover shows both in words.
 * With no Git mode to show (no session, or a server without the route) the permission chip
 * renders alone, as before.
 */
export function AeComposerModeSplit({
  sessionId,
  renderPermission,
  permissionWords,
}: {
  sessionId: string | null;
  /** The permission picker, told whether it sits in the split; null when the harness has none. */
  renderPermission: (inSplit: boolean) => ReactNode;
  /** The permission mode in full words, for the tooltip. */
  permissionWords: string | null;
}) {
  const query = useAeGitMode(sessionId);
  const [tipOpen, setTipOpen] = useState(false);
  // A menu trigger prevents the pointerdown the tooltip closes on; hide it until the pointer comes back.
  const [tipHeld, setTipHeld] = useState(false);
  const showGit = !!sessionId && (query.data != null || query.isError);
  if (!showGit) return <>{renderPermission(false)}</>;
  const permission = renderPermission(true);
  const gitWords = query.data ? AE_GIT_MODE_LABELS[query.data.mode] : "Git mode not available";
  return (
    <TooltipProvider>
      <Tooltip open={tipOpen && !tipHeld} onOpenChange={setTipOpen}>
        <TooltipTrigger asChild>
          <span
            onPointerDownCapture={() => setTipHeld(true)}
            onPointerEnter={() => setTipHeld(false)}
            className="inline-flex h-8 min-w-0 shrink-0 items-center rounded-lg bg-foreground/[0.07] px-0.5 md:h-7"
            data-testid="composer-mode-split"
          >
            {permission}
            {!!permission && (
              <span className="mx-px h-3.5 w-px shrink-0 bg-foreground/20" aria-hidden />
            )}
            <GitModeHalf key={sessionId} sessionId={sessionId} />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs" data-testid="composer-mode-split-tooltip">
          {permissionWords && <span className="font-semibold">{permissionWords}</span>}
          {permissionWords && <span aria-hidden>·</span>}
          <span>{gitWords}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
