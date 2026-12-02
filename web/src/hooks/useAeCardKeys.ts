// Binds the pop-up card keys once at the app shell, and lets each card register itself
// (omnigent-ae, 2026-12-02). The rules live in `@/lib/aeCardKeys`.

import { useEffect, useRef } from "react";
import {
  type AeCardKind,
  type AeKeyEnv,
  aeFocusAfterAnswer,
  type AeRegisteredCard,
  clickAeTile,
  registerAeCard,
  registeredAeCards,
  resolveAeCardKey,
} from "@/lib/aeCardKeys";
import { overlayIsOpen } from "@/lib/aeVoiceKeys";
import { getVoiceSnapshot } from "@/lib/aeVoiceMode";
import { useChatStore } from "@/store/chatStore";

function inViewport(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight;
}

function keyEnv(): AeKeyEnv {
  const chatId = useChatStore.getState().conversationId;
  return {
    active: document.activeElement,
    doc: document,
    overlayOpen: overlayIsOpen(),
    dockOpen: document.querySelector("[data-ae-dock-open]") !== null,
    voiceOn: chatId ? getVoiceSnapshot(chatId).on : false,
    cards: registeredAeCards(),
    inView: inViewport,
  };
}

/**
 * After a key sent an answer, once the answered card has left the page: focus the message box
 * (never a card tile). Does nothing if the person moved focus meanwhile, and gives up after a
 * few seconds or when the hook unmounts.
 */
export const FOCUS_HANDOFF_MAX_MS = 5000;

const watchers = new Set<() => void>();

function moveFocusOn(root: HTMLElement | null): void {
  if (!root) return;
  const finish = (): void => {
    aeFocusAfterAnswer(keyEnv())?.focus();
  };
  if (!root.isConnected) {
    finish();
    return;
  }
  const stop = (): void => {
    watcher.disconnect();
    window.clearTimeout(giveUp);
    watchers.delete(stop);
  };
  const watcher = new MutationObserver(() => {
    if (root.isConnected) return;
    stop();
    finish();
  });
  const giveUp = window.setTimeout(stop, FOCUS_HANDOFF_MAX_MS);
  watchers.add(stop);
  watcher.observe(document.body, { childList: true, subtree: true });
}

export function useAeCardKeys(): void {
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent): void => {
      const decision = resolveAeCardKey(e, keyEnv());
      if (!decision) return;
      const { card, intent } = decision;
      const root = card.root();
      const acted =
        intent.type === "digit"
          ? card.pick(intent.n)
          : intent.type === "enter"
            ? card.enter()
            : card.escape();
      if (!acted) return;
      e.preventDefault();
      e.stopPropagation();
      if (intent.type !== "escape" && card.sent()) moveFocusOn(root);
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
      for (const stop of [...watchers]) stop();
    };
  }, []);
}

interface CardKeyOptions {
  kind: AeCardKind;
  /** The card's root; a ref to it or a getter (a marker's `closest`). */
  root: () => HTMLElement | null;
  pick?: (n: number) => boolean;
  enter?: () => boolean;
  escape?: () => boolean;
  armed?: () => boolean;
  /** True once the key just sent an answer; omitted means a pick or Enter always sends. */
  sent?: () => boolean;
}

/** Register a card for the keys. Handlers are read at press time, so no re-registration. */
export function useAeCardKeyRegistration(options: CardKeyOptions): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const card: AeRegisteredCard = {
      kind: latest.current.kind,
      root: () => latest.current.root(),
      pick: (n) => {
        const o = latest.current;
        if (o.kind === "permission" || o.kind === "plan") return false;
        return o.pick ? o.pick(n) : clickAeTile(o.root(), n);
      },
      enter: () => latest.current.enter?.() ?? false,
      escape: () => latest.current.escape?.() ?? false,
      armed: () => latest.current.armed?.() ?? true,
      sent: () => latest.current.sent?.() ?? true,
    };
    return registerAeCard(card);
  }, []);
}
