import { afterEach, describe, expect, it } from "vitest";
import type { Conversation } from "@/hooks/useConversations";
import {
  AE_FAMILY_COLORS,
  aeFamilies,
  aeFamilyChildren,
  aeFamilyHint,
  assignFamilyColors,
  familySlotChain,
  familySlotKey,
} from "./aeFamily";

function row(id: string, labels: Record<string, string> = {}, title = id): Conversation {
  return {
    id,
    object: "conversation",
    title,
    created_at: 0,
    updated_at: 0,
    labels,
    permission_level: null,
    status: "idle",
  } as Conversation;
}

afterEach(() => {
  localStorage.clear();
});

describe("aeFamilies", () => {
  it("groups a lead with the sessions it started and the forks of either", () => {
    const rows = [
      row("k1", { "ae.orch": "lead" }, "Families PR"),
      row("other", {}, "Unrelated"),
      row("lead", {}, "Role routing build"),
      // A fork copies its source's ae.orch, and still reads as a fork.
      row("fork", { "omnigent.fork.source_id": "k1", "ae.orch": "lead" }, "Families PR (fork)"),
    ];
    const { byRoot, byRow } = aeFamilies(rows);
    expect([...byRoot.keys()]).toEqual(["lead"]);
    const family = byRoot.get("lead")!;
    expect(family.members.map((c) => c.id)).toEqual(["lead", "k1", "fork"]);
    expect(family.leadTitle).toBe("Role routing build");
    expect(byRow.has("other")).toBe(false);
    expect(aeFamilyHint(byRow.get("lead")!)).toBe("Leads 2 sessions");
    expect(aeFamilyHint(byRow.get("k1")!)).toBe("Started by Role routing build");
    expect(aeFamilyHint(byRow.get("fork")!)).toBe("Forked from Families PR");
  });

  it("shows a family only with two loaded members, even when its lead is not listed", () => {
    expect(aeFamilies([row("k1", { "ae.orch": "gone" })]).byRoot.size).toBe(0);
    const orphans = aeFamilies([
      row("k1", { "ae.orch": "gone" }),
      row("k2", { "ae.orch": "gone" }),
    ]);
    const family = orphans.byRoot.get("gone")!;
    expect(family.leadTitle).toBeNull();
    expect(aeFamilyHint(orphans.byRow.get("k1")!)).toBe("Started by a session not listed here");
    // `1` is the orchestrator's "no id given", not a parent.
    expect(
      aeFamilies([row("a", { "ae.orch": "1" }), row("b", { "ae.orch": "1" })]).byRoot.size,
    ).toBe(0);
  });

  it("resolves every member of an ae.orch cycle to one top session", () => {
    const rows = [
      row("D", { "ae.orch": "A" }),
      row("A", { "ae.orch": "B" }),
      row("B", { "ae.orch": "A" }),
    ];
    const { byRoot, byRow } = aeFamilies(rows);
    expect([...byRoot.keys()]).toEqual(["A"]);
    expect([...byRow.keys()].sort()).toEqual(["A", "B", "D"]);
    expect(byRow.get("A")!.isLead).toBe(true);
  });

  it("follows a slot to the top of the ae.orch chain, never through a fork", () => {
    const rows = [row("lead"), row("k1", { "ae.orch": "lead" }), row("g", { "ae.orch": "k1" })];
    const byId = new Map(rows.map((c) => [c.id, c] as const));
    expect(familySlotKey(rows[2], byId)).toBe("lead");
    const fork = row("f", { "omnigent.fork.source_id": "lead" });
    expect(familySlotKey(fork, byId)).toBe("f");
    expect(familySlotChain(rows[2], byId)).toEqual(["k1", "lead"]);
    // The chain stops where the loaded rows do; the server may know the top.
    expect(familySlotChain(row("x", { "ae.orch": "unloaded" }), byId)).toEqual(["unloaded"]);
    const loop = [row("a", { "ae.orch": "b" }), row("b", { "ae.orch": "a" })];
    const loopIds = new Map(loop.map((c) => [c.id, c] as const));
    expect(["a", "b"]).toContain(familySlotKey(loop[0], loopIds));
  });
});

describe("assignFamilyColors", () => {
  it("keeps a family's color across lists and never gives two listed families one", () => {
    const first = assignFamilyColors(["a", "b"]);
    expect(first.get("a")).not.toBe(first.get("b"));
    // "a" left the list; "c" takes the free color and "b" keeps its own.
    const second = assignFamilyColors(["c", "b"]);
    expect(second.get("b")).toBe(first.get("b"));
    expect(second.get("c")).not.toBe(second.get("b"));
    // Past the palette, colors repeat rather than fail.
    const many = assignFamilyColors(Array.from({ length: 10 }, (_, i) => `r${i}`));
    expect(many.size).toBe(10);
    for (const index of many.values()) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(AE_FAMILY_COLORS.length);
    }
  });

  it("works when storage throws", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(assignFamilyColors(["a"]).get("a")).toBe(0);
    } finally {
      Storage.prototype.getItem = original;
    }
  });
});

describe("aeFamilyChildren", () => {
  it("walks ae.orch down to grandchildren, nearest first, and skips forks and archived rows", () => {
    const rows = [
      row("lead"),
      row("grand", { "ae.orch": "kid" }),
      row("kid", { "ae.orch": "lead" }),
      row("fork", { "ae.orch": "lead", "omnigent.fork.source_id": "kid" }),
      { ...row("gone", { "ae.orch": "lead" }), archived: true },
      { ...row("sub", { "ae.orch": "lead" }), parent_session_id: "lead" },
      row("other", { "ae.orch": "elsewhere" }),
      row("alone", { "ae.orch": "1" }),
    ];
    expect(aeFamilyChildren(rows, "lead").map((c) => c.id)).toEqual(["kid", "grand"]);
    expect(aeFamilyChildren(rows, "alone")).toEqual([]);
  });

  it("ends on an ae.orch loop and never lists the chat itself", () => {
    const rows = [row("a", { "ae.orch": "b" }), row("b", { "ae.orch": "a" })];
    expect(aeFamilyChildren(rows, "a").map((c) => c.id)).toEqual(["b"]);
  });
});

describe("a handoff chat opened by another chat", () => {
  const opened = (opener: string) => ({ "ae.orch": "1", "ae.opened_by": opener });
  const display = (rows: Conversation[]) => aeFamilies(rows, false, true);

  it("is ignored by the plain grouping, whatever the label says", () => {
    const rows = [
      row("opener", {}, "Planner"),
      row("handoff", opened("opener")),
      row("kid", { "ae.orch": "handoff" }),
      row("ghost", opened("nobody")),
    ];
    const { byRoot, byRow } = aeFamilies(rows, true);
    expect([...byRoot.keys()]).toEqual(["handoff"]);
    expect(byRoot.get("handoff")!.members.map((c) => c.id)).toEqual(["handoff", "kid"]);
    expect(byRow.get("handoff")).toMatchObject({ opened: false, viaOpener: false, isLead: true });
    expect(byRow.has("opener")).toBe(false);
  });

  it("nests under a listed opener in the display grouping, keeping its own slot", () => {
    const rows = [row("opener", {}, "Planner"), row("handoff", opened("opener"), "Build")];
    const { byRoot, byRow } = display(rows);
    expect(byRoot.get("opener")!.members.map((c) => c.id)).toEqual(["opener", "handoff"]);
    expect(byRow.get("handoff")).toMatchObject({ opened: true, viaOpener: true, isLead: false });
    expect(aeFamilyHint(byRow.get("handoff")!)).toBe("Opened by Planner");
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    expect(familySlotKey(rows[1], byId)).toBe("handoff");
    expect(familySlotChain(rows[1], byId)).toEqual([]);
    expect(aeFamilyChildren(rows, "opener")).toEqual([]);
  });

  it("shows at the top level when the opener is unlisted, archived or has another owner", () => {
    const handoff = row("handoff", opened("opener"));
    expect(display([handoff, row("x")]).byRow.has("handoff")).toBe(false);
    const archived = { ...row("opener"), archived: true } as Conversation;
    expect(display([archived, handoff]).byRow.has("handoff")).toBe(false);
    const mine = { ...row("opener"), owner: "a" } as Conversation;
    const theirs = { ...handoff, owner: "b" } as Conversation;
    expect(display([mine, theirs]).byRow.has("handoff")).toBe(false);
    expect(display([mine, { ...handoff, owner: "a" } as Conversation]).byRow.has("handoff")).toBe(
      true,
    );
  });

  it("draws the handoff chat's own helpers in the family and marks them viaOpener", () => {
    const rows = [
      row("opener"),
      row("handoff", opened("opener")),
      row("kid", { "ae.orch": "handoff" }),
    ];
    const all = display(rows);
    expect(all.byRoot.get("opener")!.members.map((c) => c.id)).toEqual([
      "opener",
      "handoff",
      "kid",
    ]);
    expect(all.byRow.get("kid")).toMatchObject({ opened: false, viaOpener: true });
  });

  it("ends on an opener loop by leaving both at the top level", () => {
    const rows = [row("a", { "ae.opened_by": "b" }), row("b", { "ae.opened_by": "a" })];
    expect(display(rows).byRoot.size).toBe(0);
  });

  it("puts every row of a nine-long opener chain in one family or at the top level", () => {
    const chain = Array.from({ length: 9 }, (_, i) =>
      row(`a${i}`, i === 0 ? {} : { "ae.opened_by": `a${i - 1}` }),
    );
    const rows = [
      ...chain,
      row("h1", { "ae.opened_by": "a8" }),
      row("h2", { "ae.opened_by": "a8" }),
    ];
    const { byRoot, byRow } = display(rows);
    const seen = new Set<string>();
    for (const family of byRoot.values()) {
      for (const member of family.members) {
        expect(seen.has(member.id)).toBe(false);
        seen.add(member.id);
        expect(byRow.get(member.id)!.family).toBe(family);
      }
    }
    // The two handoffs past the depth cap draw at the top level, not under a mid-chain row.
    expect(byRow.has("h1")).toBe(false);
    expect(byRow.has("h2")).toBe(false);
    expect(byRoot.get("a0")!.members).toHaveLength(9);
  });
});
