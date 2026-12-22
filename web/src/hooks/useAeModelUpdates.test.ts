// The update nudge's Undo records: kept per preset, and dropped with a deleted preset so a new
// preset that reuses its id starts clean (PR 1024 review, 2026-12-22).
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { aeWithRow } from "@/lib/aeModelUpdates";
import type { AeRoleTable } from "@/lib/aeRoles";
import { type AeSaveRows, useAeModelUpdates } from "./useAeModelUpdates";

const CLAUDE = ["claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"];
const OLD = {
  lead: { mode: "session" },
  planner: { mode: "fixed", model: "claude-haiku-5-5", effort: "high" },
  reviewer: { mode: "fixed", model: "claude-haiku-5-5", effort: "medium" },
  builder: { mode: "fixed", model: "claude-sonnet-5-5", effort: "medium" },
  helper: { mode: "fixed", model: "claude-haiku-5-5", effort: "low" },
} as AeRoleTable;

interface Props {
  id: string;
  roles: AeRoleTable;
  ids: string[];
}

function setup() {
  let table = OLD;
  const save: AeSaveRows = async (changes) => {
    table = changes.reduce((t, c) => aeWithRow(t, c.key, c.to), table);
    return { how: "saved", already: [] };
  };
  const hook = renderHook(
    ({ id, roles, ids }: Props) => useAeModelUpdates(id, roles, CLAUDE, [], save, ids),
    { initialProps: { id: "a", roles: OLD, ids: ["a", "b"] } },
  );
  return { hook, table: () => table };
}

describe("useAeModelUpdates Undo records", () => {
  it("keeps a preset's Undo across a switch to another preset and back", async () => {
    const { hook, table } = setup();
    await act(async () => hook.result.current.update("builder"));
    const updated = table();
    hook.rerender({ id: "a", roles: updated, ids: ["a", "b"] });
    expect(hook.result.current.updated.has("builder")).toBe(true);
    hook.rerender({ id: "b", roles: OLD, ids: ["a", "b"] });
    hook.rerender({ id: "a", roles: updated, ids: ["a", "b"] });
    expect(hook.result.current.updated.has("builder")).toBe(true);
  });

  it("drops a deleted preset's Undo, so a new preset with its id has none", async () => {
    const { hook, table } = setup();
    await act(async () => hook.result.current.update("builder"));
    const updated = table();
    hook.rerender({ id: "a", roles: updated, ids: ["a", "b"] });
    // Preset a is deleted and b opens; then a new preset reuses the id a, on the newer model.
    hook.rerender({ id: "b", roles: OLD, ids: ["b"] });
    hook.rerender({ id: "a", roles: updated, ids: ["a", "b"] });
    expect(hook.result.current.updated.size).toBe(0);
  });
});
