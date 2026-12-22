// A family lead row's fixed right-hand slots (omnigent-ae, 2026-10-26). Reading
// right to left: the open/close chevron (20px, 4px from the edge), then the time or
// alert dot (right-aligned in the 34px AE_TIME_COLUMN; the title's reserve follows
// what the slot holds, aeLeadRowGeometry). Each slot is absolutely placed from the
// row's right edge, so none moves when the pointer arrives; the hover actions
// overlay the time column and never reach the chevron, and the title truncates at
// their left edge. Rows: shell/Sidebar.tsx,
// AeFamilyTree.tsx.
//
// The thinking spinner (the lead's own turn, or a folded-away child's) takes the
// time's place, since "now" is all the time would say. It used to keep a 16px slot
// of its own on every lead row, which left about 28px of the title empty on an
// idle row (the owner, 2026-10-26). Only when the time slot holds another marker (an
// unseen dot, a draft, the "Needs response" bubble) does the spinner sit left of it.

import { AE_TIME_COLUMN } from "@/lib/aeFamilyBadge";

/** The chevron's slot: 20px square, 4px from the row's right edge. */
export const AE_LEAD_CHEVRON_SLOT =
  "absolute right-1 flex size-5 shrink-0 items-center justify-center";

/** The time or alert-dot slot: the shared 34px column, right-aligned, left of the chevron. */
export const AE_LEAD_TIME_SLOT = `w-[34px] justify-end ${AE_TIME_COLUMN}`;

/** The thinking spinner's slot when the time slot holds another marker: 16px, left of it. */
export const AE_LEAD_SPINNER_SLOT = "w-4 justify-center";

// Geometry in px, measured from the row's right edge. Every number below comes from
// the one before it, so a slot cannot drift from its neighbour.
const GAP = 4;
const CHEVRON_RIGHT = 4;
const CHEVRON_W = 20;
const TIME_RIGHT = CHEVRON_RIGHT + CHEVRON_W + GAP; // 28
const SPINNER_W = 16;
const SHARED_W = 24;
const TITLE_GAP = 8;

/** The "Needs response" marker: a 20px speech bubble (AeAwaitingMarker). */
export const AE_AWAITING_MARKER_W = 20;
/** A folded family's question count left of the bubble: 14px of digits and a 2px gap. */
export const AE_AWAITING_COUNT_W = 16;

// What the time slot holds, px wide, so the title runs up to it at rest (the owner,
// 2026-12-10: the slot used to keep 34px for a 14px spinner or a 7px dot). The time
// text is measured where it renders; 34px (the column) stands in until it is.
const CONTENT_W = {
  awaiting: AE_AWAITING_MARKER_W,
  spinner: 14,
  unseen: 7,
  disconnected: 8,
  icon: 14,
} as const;
const TIME_FALLBACK_W = 34;

/**
 * How wide a marker in the time slot is: the speech bubble (and a family's count), the unseen dot, the
 * disconnected ring, a spinner, or a 14px icon (an error, or the draft pencil, `null`).
 */
export function aeSlotMarkerWidth(kind: string | null, counted = false): number {
  if (kind === "awaiting") return CONTENT_W.awaiting + (counted ? AE_AWAITING_COUNT_W : 0);
  if (kind === "unseen" || kind === "disconnected") return CONTENT_W[kind];
  if (kind === "running" || kind === "starting") return CONTENT_W.spinner;
  return CONTENT_W.icon;
}

/**
 * How wide a wide activity badge is until it is measured, from the reserves the other
 * rows used to give it (reserve minus the 4px right offset and the 8px title gap): a
 * scheduled time pr-20 -> 68, any other activity badge pr-14 -> 44. Once measured the
 * badge keeps only its own width, so a "6 PM" clock and the spinner beside it no
 * longer cut the title short (the owner, 2026-12-10).
 */
const WIDE_WIDTH = { scheduled: 68, badge: 44 } as const;
export type AeLeadWideMarker = keyof typeof WIDE_WIDTH;

export interface AeLeadRowGeometry {
  /** Right offset of the marker in the time slot, px. */
  markerRight: number;
  /**
   * Right offset of the spinner, px: the time slot's own offset when the spinner
   * takes it, else left of the marker there; null when no spinner shows.
   */
  spinnerRight: number | null;
  /** The spinner sits in the time slot, in place of the time. */
  spinnerInTime: boolean;
  /** Right offset of the "shared" icon, px; null when the row is not shared. */
  sharedRight: number | null;
  /** The row's right padding, px: the title ends here. */
  reserve: number;
}

/**
 * Where a lead's markers sit and how much padding the title keeps, decided by
 * (shared, wide badge, what the time slot holds, spinner showing). The time slot is
 * right-anchored and as wide as what it holds: the marker, the time text, the
 * spinner when it takes the time's place, or nothing. Otherwise the spinner sits
 * left of the marker (a wide badge grows left from the time slot). The shared icon
 * sits left of whatever is leftmost.
 */
export function aeLeadRowGeometry(opts: {
  shared: boolean;
  wide: AeLeadWideMarker | null;
  /** The time slot holds a marker of its own (a state badge or the draft pencil). */
  marker: boolean;
  /**
   * The marker's width (aeSlotMarkerWidth) when `marker`, a wide badge's rendered
   * width, else the time text's rendered width; 0 when the slot is empty, null while
   * the time or the wide badge is unmeasured.
   */
  slotWidth: number | null;
  spinner: boolean;
}): AeLeadRowGeometry {
  const spinnerInTime = opts.spinner && !opts.marker;
  const spinnerBeside = opts.spinner && opts.marker;
  const content =
    opts.wide !== null
      ? (opts.slotWidth ?? WIDE_WIDTH[opts.wide])
      : spinnerInTime
        ? CONTENT_W.spinner
        : (opts.slotWidth ?? TIME_FALLBACK_W);
  const markerLeft = TIME_RIGHT + content;
  const spinnerRight = spinnerInTime ? TIME_RIGHT : spinnerBeside ? markerLeft + GAP : null;
  const left = spinnerBeside ? markerLeft + GAP + SPINNER_W : markerLeft;
  const sharedRight = opts.shared ? left + GAP : null;
  const reserve = sharedRight === null ? left + TITLE_GAP : sharedRight + SHARED_W + TITLE_GAP;
  return { markerRight: TIME_RIGHT, spinnerRight, spinnerInTime, sharedRight, reserve };
}

/**
 * The hover actions' wrapper: right of the chevron's slot, left of nothing. It is
 * pointer-events-none, so the row link under it keeps every click (the buttons turn
 * pointer events back on), and md and up only, so a phone has no strip over the time.
 */
export const AE_LEAD_ACTIONS_OVERLAY = "pointer-events-none right-[28px] pr-0.5 hidden md:flex";

// While the actions show (hover, focus inside the actions, or an open menu), the
// title ends at the actions' left edge, as a standalone row's does with pr-20. It
// used to run on under a fade, which left it readable behind the pin (the owner,
// 2026-10-26). Pin, archive and kebab are three 24px buttons with two 2px gaps,
// right of the wrapper's 2px padding: 28 + 2 + 76 = 106. `!` beats the row's inline
// padding; written out in full for Tailwind.
export const AE_LEAD_ACTIONS_RESERVE = [
  "md:group-hover:pr-[106px]!",
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[106px]!",
].join(" ");
/** The same reserve while the row's menu is open (it is portaled, so :hover drops). */
export const AE_LEAD_ACTIONS_RESERVE_MENU = "md:pr-[106px]!";

// The "Needs response" bubble stays in view while the actions show, 4px left of
// them (106 + 4 = 110), and takes the pointer (its own box only, `*:`, so the rest
// of the slot still clicks through to the row) so its tooltip can be reached; the
// title then ends TITLE_GAP short of the bubble: 110 + 20 + 8 = 138. `!` beats the slot's inline right offset and the row's
// inline padding. Written out in full for Tailwind.
export const AE_LEAD_AWAITING_SLOT = [
  "-translate-y-1/2 pointer-events-none absolute flex h-5 items-center",
  "md:group-hover:*:pointer-events-auto md:group-hover:right-[110px]!",
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:right-[110px]!",
  "md:group-has-[[aria-expanded=true]]:right-[110px]!",
].join(" ");
export const AE_LEAD_ACTIONS_RESERVE_AWAITING = [
  "md:group-hover:pr-[138px]!",
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[138px]!",
].join(" ");
export const AE_LEAD_ACTIONS_RESERVE_MENU_AWAITING = "md:pr-[138px]!";
// With a family's count left of the bubble the title keeps 16px more: 138 + 16 = 154.
export const AE_LEAD_ACTIONS_RESERVE_AWAITING_COUNTED = [
  "md:group-hover:pr-[154px]!",
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[154px]!",
].join(" ");
export const AE_LEAD_ACTIONS_RESERVE_MENU_AWAITING_COUNTED = "md:pr-[154px]!";

// A row outside a family puts its marker in a 24px box at right-1 (center 16px from
// the edge, under the kebab), so the bubble's left edge is 4 + 2 + 20 = 26 and the
// title keeps the 8px gap: 34. With the shared icon it keeps the dot rows' pr-14.
// While its pin, archive and kebab show (pr-20, 80px), the box moves 80px in, the
// bubble's left edge is 80 + 2 + 20 = 102, and the title keeps the 8px gap: 110.
export const AE_ROW_AWAITING_RESERVE = "pr-[34px]";
export const AE_ROW_AWAITING_RESERVE_SHARED = "pr-14";
export const AE_ROW_AWAITING_SLOT = [
  "-translate-y-1/2 pointer-events-none absolute flex h-5 items-center",
  "md:group-hover:*:pointer-events-auto md:group-hover:right-20",
  "md:group-has-[:focus-visible]:right-20 md:group-has-[[aria-expanded=true]]:right-20",
].join(" ");
export const AE_ROW_AWAITING_ACTIONS_RESERVE =
  "md:group-hover:pr-[110px] md:group-has-[:focus-visible]:pr-[110px]";
export const AE_ROW_AWAITING_ACTIONS_RESERVE_MENU = "md:pr-[110px]";

// A running chat that waits keeps its 12px spinner 4px left of the bubble (its right edge at
// 26 + 4 = 30), so the title keeps 30 + 12 + 8 = 50; the shared icon moves 4px left of the
// spinner (46) and the title ends 8px short of it: 46 + 24 + 8 = 78. The spinner fades for the
// row actions, as a lead's does, so the hover reserves stay the bubble's.
export const AE_ROW_AWAITING_SPINNER_RIGHT = "right-[30px]";
export const AE_ROW_AWAITING_RUNNING_RESERVE = "pr-[50px]";
export const AE_ROW_AWAITING_RUNNING_RESERVE_SHARED = "pr-[78px]";
export const AE_ROW_AWAITING_RUNNING_SHARED_RIGHT = "right-[46px]";
// A nested handoff chat's bubble carries a count, 16px left of it (AE_AWAITING_COUNT_W): the
// spinner and the shared icon move that far left (30 + 16 = 46 for the spinner), and the title's
// line keeps 16px more inside every reserve above, at rest and while the actions show.
export const AE_ROW_AWAITING_COUNTED_RESERVE = "pr-4";
export const AE_ROW_AWAITING_COUNTED_SHIFT = "-translate-x-4";

// A row outside a family puts its time right-2, right-aligned in the 34px column; the
// title ends 8px before the text's rendered width (the --ae-time-w style the row
// sets), and the shared icon sits 4px left of it (its left edge at w + 28), with the
// title the same 8px short of the icon as on the marker rows: w + 36.
export const AE_ROW_TIME_RESERVE = "pr-[calc(var(--ae-time-w,34px)+16px)]";
export const AE_ROW_TIME_RESERVE_SHARED = "pr-[calc(var(--ae-time-w,34px)+36px)]";
export const AE_ROW_TIME_SHARED_RIGHT = "right-[calc(var(--ae-time-w,34px)+12px)]";

/** The --ae-time-w style for a measured time text; nothing while unmeasured. */
export function aeTimeWidthStyle(width: number | null): Record<string, string> | undefined {
  return width === null ? undefined : { "--ae-time-w": `${width}px` };
}

/** The buttons inside the wrapper take clicks even though the wrapper does not. */
export const AE_LEAD_ACTION_BUTTON = "pointer-events-auto";

// A lead's chevron is focusable inside the row, so its focus must not swap the time
// and spinner for the actions: only focus elsewhere in the row (the actions, the link) does.
// Written out in full for Tailwind.
export const AE_LEAD_FOCUS_HIDE =
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:opacity-0";
export const AE_LEAD_FOCUS_SHOW =
  "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:opacity-100";
/** A lead's time, dot and spinner slots: fade out with hover, focus (not the chevron) or an open menu. */
export const AE_LEAD_SLOT_FADE_OUT =
  "-translate-y-1/2 pointer-events-none absolute flex h-5 items-center transition-opacity md:group-hover:opacity-0 md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:opacity-0 md:group-has-[[aria-expanded=true]]:opacity-0";
