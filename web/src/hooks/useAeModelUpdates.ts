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

/** One row a click changes: the row as the screen shows it, and the row it becomes. */
export interface AeRowChange {
  key: string;
  from: AeRowValue;
  to: AeRowValue;
}

/** What a save did: `how` is "saved" once the saved preset has the changes, or "draft" when a row
 * on screen differs from the saved one (an unsaved edit of its own), so only the draft took them.
 * `already` names the rows whose new value is what is saved already: they get no Undo, since an
 * Undo there would save the older model the user never saved. */
export interface AeSaveResult {
  how: "saved" | "draft";
  already: readonly string[];
}

/** Saves the changes with a toast line; false when nothing changed or the save was refused. */
export type AeSaveRows = (changes: AeRowChange[], message: string) => Promise<AeSaveResult | false>;

/** A row's content, to match a slot across the draft and the saved table. */
const rowText = (row: unknown) => JSON.stringify(row);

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
  /** The presets that exist; records of any other (a deleted preset) are dropped, so a new
   * preset that reuses a deleted one's id starts with no Undo. Left out, records are kept. */
  presetIds?: readonly string[],
): AeModelUpdatesState {
  const [record, setRecord] = useState<Record_>({ presetId, roles, done: {} });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Follow the slots whenever the reviewer list changes (a removal, an edit, a save, or Discard
  // bringing a removed one back): the same object anywhere, else the same content in the same
  // place, else the same content elsewhere, else (when the length is unchanged, so an edit in
  // place) the same place. A record whose slot is gone is dropped.
  if (record.presetId !== presetId || record.roles !== roles) {
    let mine = record.done[presetId] ?? {};
    const was = aeReviewerList(record.roles.reviewer);
    const now = aeReviewerList(roles.reviewer);
    const changed = now.length !== was.length || now.some((row, i) => row !== was[i]);
    if (record.presetId === presetId && changed) {
      const taken = new Set<number>();
      const free = (i: number) => i >= 0 && i < now.length && !taken.has(i);
      const find = (from: number) => {
        const row = was[from];
        // A row that was already in the list (the same object) is untouched and belongs to its
        // own slot, so it is matched by identity only; content and place go to new rows (an edit,
        // or the copies Discard or a save brings back).
        const fresh = (i: number) => free(i) && !was.includes(now[i]);
        const tries = [
          () => now.findIndex((r, i) => free(i) && r === row),
          () => (fresh(from) && rowText(now[from]) === rowText(row) ? from : -1),
          () => now.findIndex((r, i) => fresh(i) && rowText(r) === rowText(row)),
          () => (now.length === was.length && fresh(from) ? from : -1),
        ];
        for (const attempt of tries) {
          const at = attempt();
          if (at >= 0) {
            taken.add(at);
            return at;
          }
        }
        return -1;
      };
      mine = Object.fromEntries(
        Object.entries(mine).flatMap(([key, entry]) => {
          if (!key.startsWith("reviewer:")) return [[key, entry]];
          const at = find(Number(key.slice(9)));
          return at < 0 ? [] : [[`reviewer:${at}`, { ...entry, key: `reviewer:${at}` }]];
        }),
      );
    }
    const all = Object.entries({ ...record.done, [presetId]: mine });
    setRecord({
      presetId,
      roles,
      done: Object.fromEntries(
        presetIds ? all.filter(([id]) => id === presetId || presetIds.includes(id)) : all,
      ),
    });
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
    const changes: AeRowChange[] = [];
    for (const update of updates) {
      const before = aeRowAt(next, update.key);
      const after = aeApplyUpdate(next, update);
      const row = aeRowAt(after, update.key);
      if (!before || !row || after === next) continue;
      next = after;
      changes.push({ key: update.key, from: before, to: row });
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
    const result = await onSave(
      changes,
      entries.length === 1
        ? `${entries[0].name} now on ${entries[0].toLabel}.`
        : `${entries.length} models updated.`,
    );
    if (!result) return;
    const kept = entries.filter((e) => !result.already.includes(e.key));
    // An already-saved row also loses any older record, which would otherwise come back to life.
    setMine(id, (mine) => ({
      ...Object.fromEntries(Object.entries(mine).filter(([k]) => !result.already.includes(k))),
      ...Object.fromEntries(kept.map((e) => [e.key, e])),
    }));
    // Focus a row that shows an Undo; an already-saved row shows no chip to focus.
    setFocusKey(kept[0]?.key ?? null);
    const how = result.how === "saved" ? "and saved" : "but not saved yet";
    setAnnouncement(
      entries.length === 1
        ? `${entries[0].name} updated to ${entries[0].toLabel} ${how}`
        : `${entries.length} models updated ${how}`,
    );
  };
  const revert = async (all: AeUpdated[]) => {
    // Only rows Undo actually changes: a row moved off the new model by hand is left alone.
    const changes: AeRowChange[] = [];
    const entries = all.filter((entry) => {
      const current = aeRowAt(roles, entry.key);
      const back = current && undone(current, entry);
      if (!current || !back || back === current) return false;
      changes.push({ key: entry.key, from: current, to: back });
      return true;
    });
    if (entries.length === 0) return;
    const id = presetId;
    const result = await onSave(
      changes,
      entries.length === 1
        ? `${entries[0].name} back on ${entries[0].fromLabel}.`
        : `${entries.length} models put back.`,
    );
    if (!result) return;
    const gone = entries.map((e) => e.key);
    setMine(id, (mine) =>
      Object.fromEntries(Object.entries(mine).filter(([k]) => !gone.includes(k))),
    );
    setFocusKey(entries[0].key);
    const how = result.how === "saved" ? "and saved" : "but not saved yet";
    setAnnouncement(
      entries.length === 1
        ? `${entries[0].name} restored to ${entries[0].fromLabel} ${how}`
        : `${entries.length} models restored ${how}`,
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
