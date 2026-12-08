import { partialMatchKey } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { AE_RAIL_SECTIONS } from "@/lib/aeSessionRail";
import {
  AE_MASTER_MODE_QUERY_KEY,
  aeAwayDay,
  aeAwayEndFrom,
  aeDeployUnknown,
  aeMasterModeOf,
  aeRailSectionsFor,
  errorText,
} from "./aeMasterMode";

describe("AE_MASTER_MODE_QUERY_KEY", () => {
  it("is not under the master chat key the rail list subscribes to", () => {
    expect(partialMatchKey(AE_MASTER_MODE_QUERY_KEY, AE_MASTER_CHAT_QUERY_KEY)).toBe(false);
  });
});

describe("aeAwayDay", () => {
  const now = new Date(2026, 11, 3, 22, 30);
  const at = (d: Date) => Math.floor(d.getTime() / 1000);
  it("is empty today, tomorrow the next day, else the weekday", () => {
    expect(aeAwayDay(at(new Date(2026, 11, 3, 23, 0)), now)).toBe("");
    expect(aeAwayDay(at(new Date(2026, 11, 4, 8, 0)), now)).toBe("tomorrow");
    const later = new Date(2026, 11, 5, 8, 0);
    expect(aeAwayDay(at(later), now)).toBe(
      later.toLocaleDateString(undefined, { weekday: "long" }),
    );
  });
});

describe("aeDeployUnknown", () => {
  it("names which deploy parts a failed read leaves unknown", () => {
    expect(aeDeployUnknown([])).toEqual({ hold: false, merged: false });
    expect(aeDeployUnknown(["the Parking Lot: down"])).toEqual({ hold: false, merged: false });
    expect(aeDeployUnknown(["merged pull requests: OSError"])).toEqual({
      hold: false,
      merged: true,
    });
    expect(aeDeployUnknown(["pull requests: refused (403)"])).toEqual({
      hold: false,
      merged: true,
    });
    expect(aeDeployUnknown(["admin state: TimeoutError"])).toEqual({ hold: true, merged: true });
  });
});

describe("aeRailSectionsFor", () => {
  it("shows only the slim panel beside the master chat", () => {
    expect(aeRailSectionsFor(AE_RAIL_SECTIONS, true)).toEqual(["master"]);
  });
  it("never shows the master panel beside another chat", () => {
    const shown = aeRailSectionsFor(AE_RAIL_SECTIONS, false);
    expect(shown).not.toContain("master");
    expect(shown).toHaveLength(AE_RAIL_SECTIONS.length - 1);
  });
});

describe("aeMasterModeOf", () => {
  const body = {
    mode: "away",
    away_until: 1_800_000_000,
    merges: 1,
    merge_cap: 5,
    away_available: true,
    wakes_today: 3,
  };
  it("reads the server's answer", () => {
    expect(aeMasterModeOf(body)).toEqual({
      mode: "away",
      awayUntil: 1_800_000_000,
      merges: 1,
      mergeCap: 5,
      awayAvailable: true,
      wakesToday: 3,
      previous: "ask",
    });
  });
  it("reads Off, and the mode an Away window returns to", () => {
    expect(aeMasterModeOf({ ...body, mode: "off", away_until: null })?.mode).toBe("off");
    expect(aeMasterModeOf({ ...body, mode: "off", away_until: null })?.previous).toBeNull();
    expect(aeMasterModeOf({ ...body, previous: "off" })?.previous).toBe("off");
    expect(aeMasterModeOf({ ...body, previous: "steer" })?.previous).toBe("steer");
    expect(aeMasterModeOf({ ...body, previous: "away" })?.previous).toBe("ask");
  });
  it("refuses an unknown mode or an Away without an end", () => {
    expect(aeMasterModeOf({ ...body, mode: "auto" })).toBeNull();
    expect(aeMasterModeOf({ ...body, away_until: null })).toBeNull();
    expect(aeMasterModeOf(null)).toBeNull();
  });
  it("reads Away as off unless the server says the check is there", () => {
    expect(aeMasterModeOf({ ...body, away_available: "yes" })?.awayAvailable).toBe(false);
  });
});

describe("aeAwayEndFrom", () => {
  const now = new Date(2026, 11, 3, 22, 30);
  it("is today when the time is still ahead, else tomorrow", () => {
    expect(new Date(aeAwayEndFrom("23:00", now)! * 1000).getDate()).toBe(3);
    const next = new Date(aeAwayEndFrom("08:00", now)! * 1000);
    expect([next.getDate(), next.getHours()]).toEqual([4, 8]);
  });
  it("refuses a malformed time", () => {
    expect(aeAwayEndFrom("8am", now)).toBeNull();
    expect(aeAwayEndFrom("25:00", now)).toBeNull();
  });
});

describe("errorText", () => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("shows the reason a guard sends as detail", async () => {
    const res = reply(403, { detail: "This change needs a browser sign-in on this device." });
    expect(await errorText(res, "change")).toBe("This change needs a browser sign-in on this device.");
  });
  it("prefers error.message and keeps the reload fallback without a reason", async () => {
    expect(await errorText(reply(422, { error: { message: "Nothing changed." } }), "change")).toBe(
      "Nothing changed.",
    );
    expect(await errorText(reply(403, {}), "change")).toBe(
      "Changing the mode failed (403). Reload the page and try again.",
    );
  });
});
