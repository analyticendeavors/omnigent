// The waiting cards' buttons (omnigent-ae, 2026-12-10): one filled main action, every other
// button outlined, so the next step reads at a glance in light and dark. Measured against the
// card in both themes: the outline edge passes 3:1 and every label 4.5:1.

/** What every card button shares: size, wrap, focus ring, 44 px tall on a phone. */
export const AE_BTN =
  "inline-flex max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-[11px] py-1 text-left text-[13px] font-semibold wrap-anywhere focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 max-md:min-h-11";

/** The main action: filled with the theme's primary. */
export const AE_BTN_MAIN =
  "border-primary bg-primary text-primary-foreground hover:bg-primary/85 dark:border-primary dark:bg-primary dark:text-primary-foreground";

/** Every other action: outlined on the page colour. */
export const AE_BTN_OTHER =
  "border-foreground/60 bg-background text-foreground hover:bg-foreground/10 dark:border-[#9097a3] dark:bg-[#1b1e24] dark:text-[#f1f1f3] dark:hover:bg-[#2b2d35]";

/** A choice tile (label plus detail): outlined like any other action. */
export const AE_TILE =
  "cursor-pointer rounded-lg border border-foreground/60 bg-background px-[11px] py-1.5 text-left text-foreground wrap-anywhere hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50 dark:border-[#9097a3] dark:bg-[#1b1e24] dark:text-[#f1f1f3] dark:hover:bg-[#2b2d35]";

/** The recommended tile: filled; its detail line stays readable on the fill. */
export const AE_TILE_MAIN =
  "border-primary bg-primary text-primary-foreground hover:bg-primary/85 dark:border-primary dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/85 [&_.ae-detail]:text-primary-foreground/80";

/** The Recommended badge on an outlined button. */
export const AE_BADGE =
  "ml-1.5 inline-block rounded-full border border-brand-accent/60 bg-brand-accent/[0.18] px-[7px] align-[1px] text-[10.5px] leading-[17px] font-bold tracking-[0.02em] text-pink-700 dark:text-[#f9a8d4]";

/** The Recommended badge on a filled button: an opaque pink chip, so it passes on every palette's fill. */
export const AE_BADGE_ON_FILL =
  "ml-1.5 inline-block rounded-full border border-[#f9a8d4] bg-[#fdf2f8] px-[7px] align-[1px] text-[10.5px] leading-[17px] font-bold tracking-[0.02em] text-[#9d174d] dark:border-[#be185d] dark:bg-[#fdf2f8] dark:text-[#9d174d]";

/** Explain more as words, with a circled "?". */
export const AE_EXPLAIN =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-transparent px-2.5 py-1 text-[13px] font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50 dark:border-[#4a4d57] dark:text-[#c9ccd4]";

/** Explain more on a phone: a 28 px "?" beside the kind tag, its tap area 44 px. */
export const AE_EXPLAIN_Q =
  "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-foreground/45 bg-background text-[13px] font-bold text-foreground before:absolute before:-inset-2 before:content-[''] hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50 aria-expanded:border-foreground aria-expanded:bg-foreground/10 dark:border-[#9097a3] dark:bg-[#1b1e24]";

/** A conflict's red words: the PR row, the merge card and the waiting item. */
export const AE_CONFLICT_TEXT = "text-red-600 dark:text-red-400";

/** A card that waits on the user in another chat's name: grey edge and ground, never amber. */
export const AE_NEUTRAL_CARD = "border-foreground/30 bg-foreground/[0.03]";
