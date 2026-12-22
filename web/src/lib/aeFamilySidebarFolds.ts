// The sidebar's folds as the open chat sees them (omnigent-ae, 2026-12-21): the family of the
// open chat unfolds while that chat is hidden in it, and so does the nested handoff chat whose
// helper it is. Apart from `aeFamilyNested.ts`, which the tree itself imports.

import { useMemo, useRef } from "react";
import type { AeFamilies } from "@/lib/aeFamily";
import { aeNestedAbove, aeNestedKey } from "@/lib/aeFamilyNested";
import { useAeEffectiveFolds, useAeFamilyFolds } from "@/lib/aeFamilyTree";

/** The stored folds, with the open chat in view for this visit until the user toggles any fold. */
export function useAeSidebarFolds(
  display: AeFamilies,
  activeId: string | null,
): ReadonlySet<string> {
  const remembered = useAeFamilyFolds();
  const root = activeId ? (display.byRow.get(activeId)?.family.root ?? null) : null;
  const effective = useAeEffectiveFolds(remembered, activeId, root);
  const above = useMemo(() => aeNestedAbove(display, activeId), [display, activeId]);
  const visit = useRef<{ id: string | null; folds: ReadonlySet<string> } | null>(null);
  if (visit.current?.id !== activeId) visit.current = { id: activeId, folds: remembered };
  const show = visit.current.folds === remembered ? above : null;
  return useMemo(
    () => (show === null ? effective : new Set([...effective, aeNestedKey(show)])),
    [effective, show],
  );
}
