// Number keys, Enter and Esc for the pop-up cards (omnigent-ae, 2026-12-02). Pure: which key
// means what, which registered card owns it, and when it is ignored. `useAeCardKeys` binds it.
// A key never does more than a tap on the same control; a permission or plan card takes no digit at
// all, so only Tab and the control's own Enter or click can approve.

export type AeCardKind = "question" | "choice" | "permission" | "plan";

export interface AeRegisteredCard {
  kind: AeCardKind;
  root: () => HTMLElement | null;
  /** Digit n (1 to 4). True when it acted; a permission or plan card never does. */
  pick: (n: number) => boolean;
  /** Enter from the page or from inside the card (not from a button). True when it acted. */
  enter: () => boolean;
  /** Esc. True when it acted. */
  escape: () => boolean;
  /** True once the action just taken sent an answer (a pick that only opens Details has not). */
  sent: () => boolean;
  /** False inside the one-tap mis-tap guard window: every key does nothing, like a tap. */
  armed: () => boolean;
}

const cards = new Set<AeRegisteredCard>();

export function registerAeCard(card: AeRegisteredCard): () => void {
  cards.add(card);
  return () => {
    cards.delete(card);
  };
}

export function registeredAeCards(): AeRegisteredCard[] {
  return [...cards];
}

export type AeKeyIntent = { type: "digit"; n: number } | { type: "enter" } | { type: "escape" };

type KeyFacts = Pick<
  KeyboardEvent,
  "key" | "repeat" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented"
> & { isComposing?: boolean; keyCode?: number };

/** What a key press asks for, or null when it is not ours (a modifier, a repeat, IME, other key). */
export function aeKeyIntent(e: KeyFacts): AeKeyIntent | null {
  if (e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) {
    return null;
  }
  if (e.isComposing || e.keyCode === 229) return null;
  if (e.key === "Enter") return { type: "enter" };
  if (e.key === "Escape") return { type: "escape" };
  if (/^[1-4]$/.test(e.key)) return { type: "digit", n: Number(e.key) };
  return null;
}

const TEXT_INPUT =
  /^(?:text|search|url|tel|email|password|number|date|time|datetime-local|month|week)$/;

/** A field the person types into: a digit there belongs to the field. */
export function isTypingTarget(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return TEXT_INPUT.test(el.type);
  return el.isContentEditable;
}

/** A control whose own Enter does something (press, follow, toggle): Enter there is not ours. */
export function hasOwnEnter(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.closest('button, a[href], summary, [role="button"], [role="link"]') !== null;
}

function onPage(el: Element | null, doc: Document): boolean {
  return el === null || el === doc.body || el === doc.documentElement;
}

export interface AeKeyEnv {
  active: Element | null;
  doc: Document;
  overlayOpen: boolean;
  dockOpen: boolean;
  voiceOn: boolean;
  cards: readonly AeRegisteredCard[];
  inView: (el: HTMLElement) => boolean;
}

/** A card of the main chat (not the dock tray, the Inbox or a side pane). */
function isMainChatCard(root: HTMLElement): boolean {
  return (
    root.closest("[data-ae-question]") !== null && root.closest("[data-ae-main-chat]") !== null
  );
}

interface LiveCard {
  card: AeRegisteredCard;
  root: HTMLElement;
}

function liveCards(list: readonly AeRegisteredCard[]): LiveCard[] {
  return list
    .map((card) => ({ card, root: card.root() }))
    .filter((c): c is LiveCard => c.root !== null);
}

/** A question or choice card: a digit there is a tap, never an approval. */
function isActionable(card: AeRegisteredCard): boolean {
  return card.kind === "question" || card.kind === "choice";
}

/** Pending question or choice cards of the main chat that are in view, in page order. */
function pageCards(env: AeKeyEnv): LiveCard[] {
  return liveCards(env.cards)
    .filter((c) => isActionable(c.card) && isMainChatCard(c.root) && env.inView(c.root))
    .sort((a, b) =>
      a.root.compareDocumentPosition(b.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
}

/**
 * The card that takes the keys: the one holding focus. With focus on the page, only when exactly
 * one question or choice card of the main chat is in view; a permission or plan card never takes
 * a key from the page, and two cards in view leave the page keys to nobody.
 */
export function aeKeyOwner(env: AeKeyEnv): AeRegisteredCard | null {
  if (env.active && !onPage(env.active, env.doc)) {
    return liveCards(env.cards).find((c) => c.root.contains(env.active))?.card ?? null;
  }
  const page = pageCards(env);
  return page.length === 1 ? page[0]!.card : null;
}

/** Where focus goes once the answered card has left: the main message box (not a dialog's or the side chat's), never a card tile. */
export function aeFocusAfterAnswer(env: AeKeyEnv): HTMLElement | null {
  if (!onPage(env.active, env.doc)) return null;
  const boxes = env.doc.querySelectorAll<HTMLElement>("[data-composer-card] textarea");
  return (
    [...boxes].find((box) => box.closest('[role="dialog"], [data-ae-side-pane]') === null) ?? null
  );
}

export interface AeKeyDecision {
  card: AeRegisteredCard;
  intent: AeKeyIntent;
}

/** The whole ignore matrix: a decision, or null to leave the key alone. */
export function resolveAeCardKey(e: KeyFacts, env: AeKeyEnv): AeKeyDecision | null {
  const intent = aeKeyIntent(e);
  if (!intent) return null;
  if (env.overlayOpen || env.dockOpen || env.voiceOn) return null;
  if (isTypingTarget(env.active)) return null;
  const card = aeKeyOwner(env);
  if (!card || !card.armed()) return null;
  if (intent.type === "enter" && hasOwnEnter(env.active)) return null;
  return { card, intent };
}

/** The tile n of a card root: one-tap tiles and option tiles carry `data-ae-choice-index`. */
export function aeTileOf(root: HTMLElement | null, n: number): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-ae-choice-index="${n}"]`) ?? null;
}

/** Digit on a one-tap choice card: the same as a tap on tile n. */
export function clickAeTile(root: HTMLElement | null, n: number): boolean {
  const tile = aeTileOf(root, n);
  if (!tile || (tile as HTMLButtonElement).disabled) return false;
  tile.click();
  return true;
}
