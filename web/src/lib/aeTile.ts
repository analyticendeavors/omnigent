// The look of a choice tile, shared by the radio tile of a question form and the one-tap tile
// of a choice or plan card (omnigent-ae, 2026-12-01). A constant two component files share
// lives here, never in a component file, because test suites mock whole component modules.

/** Box, spacing and hover of any tile. */
export const AE_TILE_BASE =
  "flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-ui text-foreground hover:bg-muted";

/** What a radio tile adds once it is checked. */
export const AE_TILE_CHECKED =
  "has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary";

/** The small number chip of a question tile (desktop only: no coarse pointer, card wide enough). */
export const AE_KEY_CHIP =
  "hidden @md/askq:[@media(pointer:fine)]:inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-b-2 bg-background px-1 font-mono text-[11px] leading-none text-muted-foreground";

/** A bottom row that holds only the chip shows on the same screens as the chip. */
export const AE_KEY_CHIP_ROW_ONLY = "hidden @md/askq:[@media(pointer:fine)]:flex";

/** The same chip on the master chat's cards, whose width container is `mcard`. */
export const AE_KEY_CHIP_MCARD = AE_KEY_CHIP.replace("@md/askq", "@md/mcard");
