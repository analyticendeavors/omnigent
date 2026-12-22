import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Conversation } from "@/hooks/useConversations";
import { aeFamilies } from "./aeFamily";
import { aeNestedAbove, aeNestedKey } from "./aeFamilyNested";
import { useAeSidebarFolds } from "./aeFamilySidebarFolds";
import { aeFamilyTree, resetAeFamilyFoldsCache, toggleAeFamilyFold } from "./aeFamilyTree";

function row(id: string, labels: Record<string, string> = {}, extra: Partial<Conversation> = {}) {
  return {
    id,
    object: "conversation",
    title: id,
    created_at: 0,
    updated_at: 0,
    labels,
    permission_level: null,
    status: "idle",
    ...extra,
  } as Conversation;
}

const orch = (id: string) => ({ "ae.orch": id });
const opened = (id: string) => ({ "ae.orch": "1", "ae.opened_by": id });
const forkOf = (id: string, orchId: string) => ({
  "ae.orch": orchId,
  "omnigent.fork.source_id": id,
});

function build(
  ordered: Conversation[],
  {
    folded = [] as string[],
    openCards = undefined as ReadonlyMap<string, number> | undefined,
    searching = false,
  } = {},
) {
  return aeFamilyTree(ordered, aeFamilies(ordered, true, true), {
    folded: new Set(folded),
    byLead: false,
    openCards,
    searching,
  });
}

const ids = (built: ReturnType<typeof build>) => built.sessions.map((c) => c.id);

const FAMILY = [
  row("lead"),
  row("handoff", opened("lead")),
  row("helper", orch("handoff")),
  row("sibling", orch("lead")),
];

afterEach(() => {
  localStorage.clear();
  resetAeFamilyFoldsCache();
});

describe("a nested handoff chat's helpers", () => {
  it("fold away by default, with the lines of the rows that stay", () => {
    const built = build(FAMILY);
    expect(ids(built)).toEqual(["lead", "handoff", "sibling"]);
    expect(built.tree.nestedFolds.get("handoff")).toMatchObject({ count: 1, folded: true });
    expect(built.tree.rows.get("handoff")).toMatchObject({ depth: 1, more: true, stem: false });
    // The family's own numbers still hold every session.
    expect(built.tree.leads.get("lead")).toMatchObject({ count: 3, folded: false });
  });

  it("show under the handoff chat while its nested key is stored", () => {
    const built = build(FAMILY, { folded: [aeNestedKey("handoff")] });
    expect(ids(built)).toEqual(["lead", "handoff", "helper", "sibling"]);
    expect(built.tree.nestedFolds.get("handoff")).toMatchObject({ count: 1, folded: false });
    expect(built.tree.rows.get("helper")).toMatchObject({ depth: 2 });
  });

  it("are counted without the closed ones, at any depth; no chip when none is open", () => {
    const ordered = [
      ...FAMILY,
      row("grandchild", orch("helper")),
      row("closed", { ...orch("handoff"), "ae.status": "reference" }),
    ];
    const built = build(ordered);
    expect(built.tree.nestedFolds.get("handoff")?.count).toBe(2);
    expect(ids(built)).not.toContain("grandchild");
    expect([...built.tree.closed.values()][0]).toMatchObject({ kind: "fold", count: 1 });
    const none = build([
      row("lead"),
      row("handoff", opened("lead")),
      row("closed", { ...orch("handoff"), "ae.status": "reference" }),
    ]);
    expect(none.tree.nestedFolds.size).toBe(0);
  });

  it("stay in view when the handoff chat is closed: it has no row to carry a chip", () => {
    const ordered = FAMILY.map((c) =>
      c.id === "handoff" ? row("handoff", { ...opened("lead"), "ae.status": "reference" }) : c,
    );
    const built = build(ordered, { openCards: new Map([["helper", 1]]) });
    // The handoff chat itself is in the family's closed group, one folded row after these.
    expect(ids(built).slice(0, 3)).toEqual(["lead", "helper", "sibling"]);
    expect(ids(built)).not.toContain("handoff");
    expect([...built.tree.closed.values()][0]).toMatchObject({ kind: "fold", count: 1 });
    expect(built.tree.nestedFolds.size).toBe(0);
    expect(aeNestedAbove(aeFamilies(ordered, true, true), "helper")).toBeNull();
  });

  it("leave a fork and a second handoff chat in view, under the handoff row", () => {
    const built = build([
      ...FAMILY,
      row("fork", forkOf("helper", "handoff")),
      row("second", opened("helper")),
      row("second-helper", orch("second")),
    ]);
    expect(ids(built)).toEqual(["lead", "handoff", "fork", "second", "sibling"]);
    expect(built.tree.rows.get("fork")).toMatchObject({ depth: 2, more: true });
    expect(built.tree.rows.get("second")).toMatchObject({ depth: 2, more: false });
    expect(built.tree.nestedFolds.get("second")).toMatchObject({ count: 1, folded: true });
  });

  it("stay in view when the handoff chat leads its own family at the top level", () => {
    const built = build([row("handoff", opened("gone")), row("helper", orch("handoff"))]);
    expect(ids(built)).toEqual(["handoff", "helper"]);
    expect(built.tree.nestedFolds.size).toBe(0);
  });

  it("stay in view during a search", () => {
    const built = build(FAMILY, { searching: true });
    expect(ids(built)).toContain("helper");
    expect(built.tree.nestedFolds.size).toBe(0);
  });

  it("roll what waits, and a run, up to the handoff row while folded only", () => {
    const ordered = [
      row("lead"),
      row("handoff", opened("lead")),
      row("helper", orch("handoff"), { status: "running", pending_elicitations_count: 1 }),
    ];
    const openCards = new Map([["helper", 2]]);
    expect(build(ordered, { openCards }).tree.nestedFolds.get("handoff")).toEqual({
      count: 1,
      folded: true,
      waiting: { count: 1, cards: 2 },
      running: true,
    });
    expect(
      build(ordered, { openCards, folded: [aeNestedKey("handoff")] }).tree.nestedFolds.get(
        "handoff",
      ),
    ).toEqual({ count: 1, folded: false, waiting: { count: 0, cards: 0 }, running: false });
    // The handoff chat's own spinner says it already.
    const both = ordered.map((c) => (c.id === "handoff" ? { ...c, status: "running" } : c));
    expect(build(both as Conversation[]).tree.nestedFolds.get("handoff")?.running).toBe(false);
  });
});

describe("useAeSidebarFolds", () => {
  const display = aeFamilies([...FAMILY, row("fork", forkOf("helper", "handoff"))], true, true);

  it("finds the handoff chat that hides a chat, and none for a chat in view", () => {
    expect(aeNestedAbove(display, "helper")).toBe("handoff");
    for (const id of ["handoff", "sibling", "fork", "lead", "unknown", null]) {
      expect(aeNestedAbove(display, id)).toBeNull();
    }
  });

  it("shows the open helper's row for this visit, until a fold is toggled", () => {
    const { result, rerender } = renderHook(({ active }) => useAeSidebarFolds(display, active), {
      initialProps: { active: "helper" as string | null },
    });
    expect(result.current.has(aeNestedKey("handoff"))).toBe(true);
    expect(localStorage.getItem("omnigent:ae-family-folds")).toBeNull();
    rerender({ active: "sibling" });
    expect(result.current.has(aeNestedKey("handoff"))).toBe(false);
    rerender({ active: "helper" });
    expect(result.current.has(aeNestedKey("handoff"))).toBe(true);
    act(() => toggleAeFamilyFold(aeNestedKey("handoff"), false));
    expect(result.current.has(aeNestedKey("handoff"))).toBe(false);
  });

  it("unfolds the family too when the open helper's whole family is folded", () => {
    toggleAeFamilyFold("lead", true);
    const { result } = renderHook(() => useAeSidebarFolds(display, "helper"));
    expect([...result.current]).toEqual([aeNestedKey("handoff")]);
  });
});
