// How a waiting card's choices look (omnigent-ae, 2026-12-10, waiting cards round 2): only the
// choice the asker marks `recommended` is pink with a Recommended badge (the first choice was
// pink on every card, Delete included), a card with a picture per choice draws each picture on
// its tile, and the tile grid's column count follows the card's own width, never the window's.

import type { AeWaitingItem, AeWaitingPicture } from "@/lib/aeWaitingCards";

/** The recommended choice's index, or null: missing, not an integer, or out of range. */
export function aeRecommendedIndex(item: AeWaitingItem, choices: readonly string[]): number | null {
  const index = item.recommended;
  if (typeof index !== "number" || !Number.isInteger(index)) return null;
  return index >= 0 && index < choices.length ? index : null;
}

/** One picture per choice, aligned to `choices`; null when the card has none or they do not line up. */
export function aeChoicePictures(
  item: AeWaitingItem,
  choices: readonly string[],
): AeWaitingPicture[] | null {
  const pictures = item.choice_pictures ?? [];
  if (pictures.length === 0 || pictures.length !== choices.length) return null;
  return pictures;
}

/**
 * The pictures the numbered strip shows when they are not drawn on the tiles: the card's plain
 * pictures, else choice pictures that do not line up with the choices (never dropped unseen).
 */
export function aeStripPictures(
  item: AeWaitingItem,
  choicePictures: readonly AeWaitingPicture[] | null,
): readonly AeWaitingPicture[] {
  if (choicePictures) return [];
  return item.pictures.length > 0 ? item.pictures : (item.choice_pictures ?? []);
}

/**
 * The tile grid's columns by the card's own width (container queries, so a split pane or a
 * window dragged narrower re-flows live): picture tiles go two up from a 440 px card; two plain
 * tiles sit side by side from 300 px (a phone-wide card), as the pop-ups' option pairs do; three
 * or more plain tiles go two up from 440 px and three up (three, five or six) from 600 px.
 */
export function aeTileColumns(count: number, pictures: boolean): string {
  if (count <= 1) return "";
  if (pictures) return "@min-[440px]/card:grid-cols-2";
  if (count === 2) return "@min-[300px]/card:grid-cols-2";
  if (count === 4) return "@min-[440px]/card:grid-cols-2";
  return "@min-[440px]/card:grid-cols-2 @min-[600px]/card:grid-cols-3";
}

/** The column widths the grid changes at, in card px, for the PR notes and the tests. */
export const AE_TILE_BREAKS = { pairs: 300, two: 440, three: 600 } as const;
