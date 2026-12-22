// A handoff chat drawn under the chat that opened it shows on one level (omnigent-ae,
// 2026-12-21): its open helpers fold behind a "+N" chip before its title. Folded is the
// default, so the stored fold set (`aeFamilyTree.ts`) holds a `nested:` key only for a
// handoff chat that is shown. Pure: the tree draws from it (`aeFamilyTree`), the hook that
// reads the stored set is in `aeFamilySidebarFolds.ts`, the chip in `shell/AeNestedFoldChip.tsx`.

import type { Conversation } from "@/hooks/useConversations";
import { type AeFamilies, type AeFamilyRole, aeFamilyChildren } from "@/lib/aeFamily";
import { aeIsClosedMember } from "@/lib/aeFamilyClosed";

/** What a nested handoff chat's chip shows. */
export interface AeNestedFold {
  /** Its open helpers, at any depth; never 0. */
  count: number;
  folded: boolean;
  /** Folded: the hidden helpers' pop-ups (`count`) and open cards, for the row's marker. */
  waiting: { count: number; cards: number };
  /** Folded with a hidden helper running while the handoff chat itself is not. */
  running: boolean;
}

/** The stored key of a nested handoff chat that is shown; a plain id is a folded family. */
export function aeNestedKey(id: string): string {
  return `nested:${id}`;
}

/** The open helpers of a nested handoff chat: closed ones are in the family's closed group. */
function helpersOf(members: readonly Conversation[], id: string): Conversation[] {
  return aeFamilyChildren(members, id).filter((c) => !aeIsClosedMember(c));
}

/**
 * Whether the row is a nested handoff chat that can hold a fold. A closed one has no row of its
 * own to carry the chip, so its open helpers stay in view.
 */
function canFold(c: Conversation, role: AeFamilyRole | undefined): boolean {
  return role?.opened === true && !role.isLead && !aeIsClosedMember(c);
}

/**
 * The folds of one family's nested handoff chats, by id, and each hidden helper with the
 * handoff chat it is folded into. A family's root is its lead, never nested.
 */
export function aeNestedFolds(
  members: readonly Conversation[],
  families: AeFamilies,
  folded: ReadonlySet<string>,
  waitingOf: (hidden: readonly Conversation[]) => { count: number; cards: number },
): { folds: Map<string, AeNestedFold>; hidden: Map<string, string> } {
  const folds = new Map<string, AeNestedFold>();
  const hidden = new Map<string, string>();
  for (const c of members) {
    if (!canFold(c, families.byRow.get(c.id))) continue;
    const helpers = helpersOf(members, c.id);
    if (helpers.length === 0) continue;
    const isFolded = !folded.has(aeNestedKey(c.id));
    const away = isFolded ? helpers : [];
    for (const helper of away) hidden.set(helper.id, c.id);
    folds.set(c.id, {
      count: helpers.length,
      folded: isFolded,
      waiting: waitingOf(away),
      running: c.status !== "running" && away.some((helper) => helper.status === "running"),
    });
  }
  return { folds, hidden };
}

/** The nested handoff chat whose fold holds the open helper `id`, or null. */
export function aeNestedAbove(families: AeFamilies, id: string | null): string | null {
  const members = id ? families.byRow.get(id)?.family.members : undefined;
  const above = members?.find(
    (c) =>
      canFold(c, families.byRow.get(c.id)) && helpersOf(members, c.id).some((h) => h.id === id),
  );
  return above?.id ?? null;
}

/** The folds as text: the kept tree changes when a chip does (`useAeStableTree`). */
export function aeNestedSignature(folds: ReadonlyMap<string, AeNestedFold>): string {
  return [...folds]
    .map(
      ([id, fold]) =>
        `${id}:${fold.count}:${+fold.folded}${+fold.running}:${fold.waiting.count}:${fold.waiting.cards}`,
    )
    .join(",");
}
