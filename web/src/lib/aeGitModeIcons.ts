// The Git mode icons and tints, shared by the composer's chip and the New session screen's
// switch (omnigent-ae, 2026-12-31).

import { CircleHelpIcon, GitMergeIcon, RocketIcon, type LucideIcon } from "lucide-react";
import type { AeGitMode } from "@/lib/aeGitMode";

/** Each mode's icon and its tint, so a closed chip or a narrow switch shows the state without words. */
export const AE_GIT_MODE_ICONS: Record<
  AeGitMode,
  { Icon: LucideIcon; tint: string; menuTint: string }
> = {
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
