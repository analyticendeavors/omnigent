import { describe, expect, it } from "vitest";
import { AE_TIME_COLUMN } from "@/lib/aeFamilyBadge";
import {
  AE_LEAD_ACTIONS_OVERLAY,
  AE_LEAD_ACTIONS_RESERVE,
  AE_LEAD_ACTIONS_RESERVE_MENU,
  AE_LEAD_CHEVRON_SLOT,
  AE_LEAD_SPINNER_SLOT,
  AE_LEAD_TIME_SLOT,
  AE_AWAITING_MARKER_W,
  AE_LEAD_AWAITING_SLOT,
  AE_LEAD_ACTIONS_RESERVE_AWAITING,
  AE_LEAD_ACTIONS_RESERVE_MENU_AWAITING,
  AE_ROW_AWAITING_RESERVE,
  AE_ROW_AWAITING_RESERVE_SHARED,
  AE_ROW_AWAITING_SLOT,
  AE_ROW_AWAITING_ACTIONS_RESERVE,
  AE_ROW_AWAITING_ACTIONS_RESERVE_MENU,
  AE_ROW_TIME_RESERVE,
  AE_ROW_TIME_RESERVE_SHARED,
  AE_ROW_TIME_SHARED_RIGHT,
  aeLeadRowGeometry,
  aeSlotMarkerWidth,
  aeTimeWidthStyle,
} from "@/lib/aeLeadRowSlots";

const classes = (cls: string) => cls.split(/\s+/);

describe("lead row slots", () => {
  it("puts the chevron in a 20px slot 4px from the edge", () => {
    expect(AE_LEAD_CHEVRON_SLOT).toContain("size-5");
    expect(classes(AE_LEAD_CHEVRON_SLOT)).toContain("right-1");
  });

  it("gives the time the shared 34px column and a beside-spinner 16px", () => {
    expect(AE_LEAD_TIME_SLOT).toContain("w-[34px]");
    expect(AE_LEAD_TIME_SLOT).toContain(AE_TIME_COLUMN);
    expect(AE_LEAD_SPINNER_SLOT).toContain("w-4");
    // chevron 4 + 20, gap 4 -> time at 28.
    const idle = aeLeadRowGeometry({
      shared: false,
      wide: null,
      marker: false,
      slotWidth: 18,
      spinner: false,
    });
    expect(idle.markerRight).toBe(28);
  });

  it("sizes markers to what they draw", () => {
    expect(AE_AWAITING_MARKER_W).toBe(20);
    expect(aeSlotMarkerWidth("awaiting")).toBe(20);
    expect(aeSlotMarkerWidth("unseen")).toBe(7);
    expect(aeSlotMarkerWidth("disconnected")).toBe(8);
    expect(aeSlotMarkerWidth("running")).toBe(14);
    expect(aeSlotMarkerWidth("error")).toBe(14);
    // The draft pencil (no session state).
    expect(aeSlotMarkerWidth(null)).toBe(14);
  });

  describe("geometry", () => {
    const g = aeLeadRowGeometry;
    const idle = { marker: false, spinner: false };
    it("idle, not shared: the title runs to the time text's measured width", () => {
      // "2d" is 18px wide: 28..46, then the 8px title gap.
      expect(g({ shared: false, wide: null, slotWidth: 18, ...idle })).toEqual({
        markerRight: 28,
        spinnerRight: null,
        spinnerInTime: false,
        sharedRight: null,
        reserve: 54,
      });
    });
    it("keeps the 34px column while the time is unmeasured", () => {
      expect(g({ shared: false, wide: null, slotWidth: null, ...idle }).reserve).toBe(70);
    });
    it("an empty time slot leaves the title running to the chevron", () => {
      expect(g({ shared: false, wide: null, slotWidth: 0, ...idle }).reserve).toBe(36);
    });
    it("idle, shared: the icon sits left of the time text", () => {
      expect(g({ shared: true, wide: null, slotWidth: 18, ...idle })).toEqual({
        markerRight: 28,
        spinnerRight: null,
        spinnerInTime: false,
        sharedRight: 50,
        reserve: 82,
      });
    });
    it.each([
      ["awaiting", 20, 56],
      ["unseen", 7, 43],
    ] as const)("a %s marker keeps %ipx, not the 34px column", (kind, w, reserve) => {
      const r = g({
        shared: false,
        wide: null,
        marker: true,
        slotWidth: aeSlotMarkerWidth(kind),
        spinner: false,
      });
      expect(aeSlotMarkerWidth(kind)).toBe(w);
      expect(r.markerRight).toBe(28);
      expect(r.reserve).toBe(reserve);
    });
    it.each([
      ["scheduled", 96],
      ["badge", 72],
    ] as const)("wide %s badge, not shared, no spinner, until measured", (wide, left) => {
      const r = g({ shared: false, wide, marker: true, slotWidth: null, spinner: false });
      expect(r.markerRight).toBe(28);
      expect(r.reserve).toBe(left + 8);
    });
    it("the bubble, shared: the icon clears it", () => {
      expect(g({ shared: true, wide: null, marker: true, slotWidth: 20, spinner: false })).toEqual({
        markerRight: 28,
        spinnerRight: null,
        spinnerInTime: false,
        sharedRight: 52,
        reserve: 84,
      });
    });
    it("a spinner with nothing else in the time slot takes the time's place at 14px", () => {
      const r = g({ shared: false, wide: null, marker: false, slotWidth: 18, spinner: true });
      expect(r.spinnerInTime).toBe(true);
      expect(r.spinnerRight).toBe(28);
      expect(r.reserve).toBe(28 + 14 + 8);
    });
    it("a spinner beside the bubble sits left of it", () => {
      const r = g({ shared: false, wide: null, marker: true, slotWidth: 20, spinner: true });
      expect(r.spinnerInTime).toBe(false);
      expect(r.spinnerRight).toBe(28 + 20 + 4);
      expect(r.reserve).toBe(52 + 16 + 8);
    });
    it("a measured wide badge keeps only its own width, the spinner right beside it", () => {
      // A "6 PM" clock is 40px: the spinner sits 4px left of it, not 4px left of the
      // 68px a long day period needs, and the title gets the 28px back (2026-12-10).
      const r = g({ shared: false, wide: "scheduled", marker: true, slotWidth: 40, spinner: true });
      expect(r.markerRight).toBe(28);
      expect(r.spinnerRight).toBe(28 + 40 + 4);
      expect(r.reserve).toBe(72 + 16 + 8);
      expect(
        g({ shared: false, wide: "badge", marker: true, slotWidth: 30, spinner: false }).reserve,
      ).toBe(28 + 30 + 8);
    });
    it("a spinner beside a wide badge starts left of it, never over it", () => {
      const r = g({ shared: false, wide: "badge", marker: true, slotWidth: null, spinner: true });
      expect(r.markerRight).toBe(28);
      expect(r.spinnerRight).toBe(28 + 44 + 4);
      expect(r.reserve).toBe(76 + 16 + 8);
      const shared = g({
        shared: true,
        wide: "scheduled",
        marker: true,
        slotWidth: null,
        spinner: true,
      });
      expect(shared.spinnerRight).toBe(28 + 68 + 4);
      expect(shared.sharedRight).toBe(100 + 16 + 4);
      expect(shared.reserve).toBe(shared.sharedRight! + 24 + 8);
    });
  });

  describe("needs-response bubble on hover", () => {
    it("moves a lead's bubble 4px left of the actions and keeps it in view", () => {
      const c = classes(AE_LEAD_AWAITING_SLOT);
      expect(c).toContain("md:group-hover:right-[110px]!");
      expect(c).toContain(
        "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:right-[110px]!",
      );
      expect(c).toContain("md:group-has-[[aria-expanded=true]]:right-[110px]!");
      expect(AE_LEAD_AWAITING_SLOT).not.toContain("opacity-0");
      // Only the bubble's own box takes the pointer, for its tooltip.
      expect(c).toContain("pointer-events-none");
      expect(c).toContain("md:group-hover:*:pointer-events-auto");
    });
    it("grows a lead's hover reserve by the bubble and a 4px gap, only for that row", () => {
      // 106 (actions) + 4 + 20.
      expect(classes(AE_LEAD_ACTIONS_RESERVE_AWAITING)).toEqual([
        "md:group-hover:pr-[138px]!",
        "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[138px]!",
      ]);
      expect(AE_LEAD_ACTIONS_RESERVE_MENU_AWAITING).toBe("md:pr-[138px]!");
    });
    it("does the same on a row outside a family", () => {
      expect(AE_ROW_AWAITING_RESERVE).toBe("pr-[34px]");
      expect(AE_ROW_AWAITING_RESERVE_SHARED).toBe("pr-14");
      expect(classes(AE_ROW_AWAITING_SLOT)).toContain("md:group-hover:right-20");
      expect(AE_ROW_AWAITING_SLOT).not.toContain("opacity-0");
      expect(AE_ROW_AWAITING_ACTIONS_RESERVE).toBe(
        "md:group-hover:pr-[110px] md:group-has-[:focus-visible]:pr-[110px]",
      );
      expect(AE_ROW_AWAITING_ACTIONS_RESERVE_MENU).toBe("md:pr-[110px]");
    });
  });

  describe("time text on a row outside a family", () => {
    it("reserves the measured width plus the gap, 34px until measured", () => {
      expect(AE_ROW_TIME_RESERVE).toBe("pr-[calc(var(--ae-time-w,34px)+16px)]");
      expect(AE_ROW_TIME_RESERVE_SHARED).toBe("pr-[calc(var(--ae-time-w,34px)+36px)]");
      expect(AE_ROW_TIME_SHARED_RIGHT).toBe("right-[calc(var(--ae-time-w,34px)+12px)]");
      expect(aeTimeWidthStyle(null)).toBeUndefined();
      expect(aeTimeWidthStyle(17)).toEqual({ "--ae-time-w": "17px" });
    });
  });

  describe("actions overlay", () => {
    it("takes no pointer events, exists only at md and up, and stays clear of the chevron", () => {
      const c = classes(AE_LEAD_ACTIONS_OVERLAY);
      expect(c).toContain("pointer-events-none");
      expect(c).toContain("hidden");
      expect(c).toContain("md:flex");
      expect(c).toContain("right-[28px]");
      expect(c).not.toContain("right-1");
    });
    it("ends the title at the actions on hover, focus inside the actions (not the chevron) and an open menu", () => {
      // 28 (chevron slot) + 2 (wrapper padding) + 3 x 24 (buttons) + 2 x 2 (gaps).
      expect(classes(AE_LEAD_ACTIONS_RESERVE)).toEqual([
        "md:group-hover:pr-[106px]!",
        "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[106px]!",
      ]);
      expect(AE_LEAD_ACTIONS_RESERVE_MENU).toBe("md:pr-[106px]!");
    });
    it("lays no fade over the title", () => {
      expect(AE_LEAD_ACTIONS_OVERLAY).not.toContain("bg-");
      expect(AE_LEAD_ACTIONS_OVERLAY).not.toContain("pl-");
    });
  });
});
