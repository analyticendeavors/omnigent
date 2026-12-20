import { describe, expect, it } from "vitest";
import type { Conversation } from "@/hooks/useConversations";
import { aeFamilyArchiveTargets } from "./AeFamilyArchive";

const row = (id: string, labels: Record<string, string> = {}) =>
  ({ id, title: id, labels, created_at: 0, updated_at: 0 }) as unknown as Conversation;

const HANDOFF = { "ae.orch": "1", "ae.opened_by": "a" };

describe("aeFamilyArchiveTargets with a handoff chat", () => {
  it("gives a handoff chat its own helpers, and its opener neither the chat nor them", () => {
    const rows = [
      row("a"),
      row("own", { "ae.orch": "a" }),
      row("b", HANDOFF),
      row("c", { "ae.orch": "b" }),
    ];
    expect(aeFamilyArchiveTargets(rows, "b").children.map((c) => c.id)).toEqual(["c"]);
    expect(aeFamilyArchiveTargets(rows, "a").children.map((c) => c.id)).toEqual(["own"]);
  });

  it("gives the same result with the opener label forged or removed", () => {
    const withLabel = [
      row("b", { ...HANDOFF, "ae.opened_by": "nobody" }),
      row("c", { "ae.orch": "b" }),
    ];
    const without = [row("b", { "ae.orch": "1" }), row("c", { "ae.orch": "b" })];
    const ids = (rows: Conversation[]) =>
      aeFamilyArchiveTargets(rows, "b").children.map((c) => c.id);
    expect(ids(withLabel)).toEqual(ids(without));
    expect(ids(withLabel)).toEqual(["c"]);
  });
});
