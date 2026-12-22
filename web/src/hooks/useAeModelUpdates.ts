// The update nudge's state for one open preset (omnigent-ae, 2026-10-26): which
// rows have a newer model, and which the user just updated, so each can be
// undone. It never changes a preset on its own; every change starts with a click.
//
// Since 2026-12-22 (vote roles-update-save-r1) Update, Update all, Undo and Undo all
// save at once: the hook hands `onSave` a change to apply to a role table, and the
// settings page applies it to the saved preset and to any unsaved draft. Before, an
// update only changed the draft, the Save button sat below the window, and leaving
// the page dropped it, so the preset looked as if it reverted. The Undo records are
// kept per preset, so switching to another preset and back keeps them.
//
// Undo puts the model back, and the effort only if it is still the one Update
// left, so an edit made in between stays. A reviewer slot has no id of its own,
// so when a slot is removed the records follow the slots that remain by object
// identity, and a record whose slot is gone is dropped.

import { useMemo, useState } from "react";
import {
  type AeModelUpdate,
  type AeRowValue,
  aeApplyUpdate,
  aeModelUpdates,
  aeRowAt,
  aeUpdateRowName,
  aeWithRow,
} from "@/lib/aeModelUpdates";
import type { AeAgentEffort } from "@/lib/aeRoleBase";
import { aeReviewerList } from "@/lib/aeReviewers";
import type { AeRoleTable } from "@/lib/aeRoles";
import type { NativeModelOption } from "@/lib/types";

export interface AeUpdated {
  key: string;
  /** The row as it was before Update. */
  before: AeRowValue;
  /** The effort Update left on the row. */
  afterEffort: AeAgentEffort | null;
  name: string;
  fromLabel: string;
  toLabel: string;
  toModel: string;
  /** Set when the new model did not offer the row's effort and it moved to this default. */
  effortFallback: AeAgentEffort | null;
  /** Updated by Update all, so one Undo all reverts the batch. */
  batch: boolean;
}

/** Applies a change to the saved preset (and any draft); resolves true once it is saved. */
export type AeSaveRows = (
  change: (roles: AeRoleTable) => AeRoleTable,
  message: string,
) => Promise<boolean>;

export interface AeModelUpdatesState {
  /** Rows with a newer model, not yet updated. */
  pending: AeModelUpdate[];
  /** Rows updated and still on that model, by key. */
  updated: ReadonlyMap<string, AeUpdated>;
  /** The rows the last Update all changed and Undo all would revert. */
  batch: AeUpdated[];
  /** The row whose chip takes keyboard focus after a click. */
  focusKey: string | null;
  /** A sentence for a polite live region. */
  announcement: string;
  update: (key: string) => void;
  updateAll: () => void;
  undo: (key: string) => void;
  undoAll: () => void;
}

const effortOf = (row: AeRowValue | null) =>
  row && (row.mode === "fixed" || row.mode === "agent") ? (row.effort ?? null) : null;

/** `current` with the model put back, and the effort too only if Update's effort is still there.
 * A row no longer on the model Update moved it to is left as it is. */
function undone(current: AeRowValue, entry: AeUpdated): AeRowValue {
  const before = entry.before;
  if (
    (current.mode !== "fixed" && current.mode !== "agent") ||
    (before.mode !== "fixed" && before.mode !== "agent") ||
    current.model !== entry.toModel
  )
    return current;
  const keepsEffort = effortOf(current) === entry.afterEffort;
  const effort = keepsEffort ? effortOf(before) : effortOf(current);
  return { ...current, model: before.model, effort } as AeRowValue;
}

interface Record_ {
  presetId: string;
  roles: AeRoleTable;
  /** Undo records by preset id, then row key. */
  done: Record<string, Record<string, AeUpdated>>;
}

export function useAeModelUpdates(
  presetId: string,
  roles: AeRoleTable,
  claude: readonly string[],
  codex: readonly NativeModelOption[],
  onSave: AeSaveRows,
): AeModelUpdatesState {
  const [record, setRecord] = useState<Record_>({ presetId, roles, done: {} });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Follow the slots when one is removed: same object, new place; a removed slot's record goes.
  if (record.presetId !== presetId || record.roles !== roles) {
    let mine = record.done[presetId] ?? {};
    const was = aeReviewerList(record.roles.reviewer);
    const now = aeReviewerList(roles.reviewer);
    if (record.presetId === presetId && now.length < was.length) {
      mine = Object.fromEntries(
        Object.entries(mine).flatMap(([key, entry]) => {
          if (!key.startsWith("reviewer:")) return [[key, entry]];
          const at = now.indexOf(was[Number(key.slice(9))]);
          return at < 0 ? [] : [[`reviewer:${at}`, { ...entry, key: `reviewer:${at}` }]];
        }),
      );
    }
    setRecord({ presetId, roles, done: { ...record.done, [presetId]: mine } });
  }
  const done = useMemo(() => record.done[presetId] ?? {}, [record, presetId]);
  const pending = useMemo(() => aeModelUpdates(roles, { claude, codex }), [roles, claude, codex]);
  // An update stays "updated" only while its row still holds the model it moved to.
  const updated = useMemo(() => {
    const live = new Map<string, AeUpdated>();
    for (const [key, entry] of Object.entries(done)) {
      const row = aeRowAt(roles, key);
      if ((row?.mode === "fixed" || row?.mode === "agent") && row.model === entry.toModel)
        live.set(key, entry);
    }
    return live;
  }, [done, roles]);
  const setMine = (
    id: string,
    edit: (mine: Record<string, AeUpdated>) => Record<string, AeUpdated>,
  ) =>
    setRecord((current) => ({
      ...current,
      done: { ...current.done, [id]: edit(current.done[id] ?? {}) },
    }));
  const apply = async (updates: AeModelUpdate[], batch: boolean) => {
    let next = roles;
    const entries: AeUpdated[] = [];
    for (const update of updates) {
      const before = aeRowAt(next, update.key);
      const after = aeApplyUpdate(next, update);
      if (!before || after === next) continue;
      next = after;
      entries.push({
        key: update.key,
        before,
        afterEffort: effortOf(aeRowAt(next, update.key)),
        name: aeUpdateRowName(update.role, update.slot),
        fromLabel: update.fromLabel,
        toLabel: update.toLabel,
        toModel: update.toModel,
        effortFallback: update.effortFallback,
        batch,
      });
    }
    if (entries.length === 0) return;
    const id = presetId;
    const saved = await onSave(
      (table) => updates.reduce((t, update) => aeApplyUpdate(t, update), table),
      entries.length === 1
        ? `${entries[0].name} now on ${entries[0].toLabel}.`
        : `${entries.length} models updated and saved.`,
    );
    if (!saved) return;
    setMine(id, (mine) => ({ ...mine, ...Object.fromEntries(entries.map((e) => [e.key, e])) }));
    setFocusKey(entries[0].key);
    setAnnouncement(
      entries.length === 1
        ? `${entries[0].name} updated to ${entries[0].toLabel} and saved`
        : `${entries.length} models updated and saved`,
    );
  };
  const revert = async (entries: AeUpdated[]) => {
    if (entries.length === 0) return;
    const id = presetId;
    const saved = await onSave(
      (table) =>
        entries.reduce((t, entry) => {
          const current = aeRowAt(t, entry.key);
          return current ? aeWithRow(t, entry.key, undone(current, entry)) : t;
        }, table),
      entries.length === 1
        ? `${entries[0].name} back on ${entries[0].fromLabel}.`
        : `${entries.length} models put back and saved.`,
    );
    if (!saved) return;
    const gone = entries.map((e) => e.key);
    setMine(id, (mine) =>
      Object.fromEntries(Object.entries(mine).filter(([k]) => !gone.includes(k))),
    );
    setFocusKey(entries[0].key);
    setAnnouncement(
      entries.length === 1
        ? `${entries[0].name} restored to ${entries[0].fromLabel} and saved`
        : `${entries.length} models restored and saved`,
    );
  };
  return {
    pending,
    updated,
    batch: [...updated.values()].filter((entry) => entry.batch),
    focusKey,
    announcement,
    update: (key) =>
      void apply(
        pending.filter((u) => u.key === key),
        false,
      ),
    updateAll: () => void apply(pending, true),
    undo: (key) => {
      const entry = updated.get(key);
      if (entry) void revert([entry]);
    },
    undoAll: () => void revert([...updated.values()].filter((entry) => entry.batch)),
  };
}
