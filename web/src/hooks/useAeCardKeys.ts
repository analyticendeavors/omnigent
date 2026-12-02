// Binds the pop-up card keys once at the app shell, and lets each card register itself
// (omnigent-ae, 2026-12-02). The rules live in `@/lib/aeCardKeys`.

import { useEffect, useRef } from "react";
import {
  type AeCardKind,
  type AeRegisteredCard,
  clickAeTile,
  focusAeTile,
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

/** After a key sent an answer: first tile of the next pending card, else the composer (no typing). */
function moveFocusOn(root: HTMLElement | null): void {
  const check = (): void => {
    if (root?.isConnected) return;
    for (const card of registeredAeCards().reverse()) {
      const next = card.root();
      const tile = next?.querySelector<HTMLElement>("[data-ae-choice-index]");
      if (tile) {
        tile.focus();
        return;
      }
    }
    document.querySelector<HTMLElement>("[data-composer-card] textarea")?.focus();
  };
  window.setTimeout(check, 150);
}

export function useAeCardKeys(): void {
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent): void => {
      const chatId = useChatStore.getState().conversationId;
      const decision = resolveAeCardKey(e, {
        active: document.activeElement,
        doc: document,
        overlayOpen: overlayIsOpen(),
        dockOpen: document.querySelector("[data-ae-dock-open]") !== null,
        voiceOn: chatId ? getVoiceSnapshot(chatId).on : false,
        cards: registeredAeCards(),
        inView: inViewport,
      });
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
      if (card.kind !== "permission" && card.kind !== "plan") moveFocusOn(root);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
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
        if (o.pick) return o.pick(n);
        return o.kind === "choice" || o.kind === "question"
          ? clickAeTile(o.root(), n)
          : focusAeTile(o.root(), n);
      },
      enter: () => latest.current.enter?.() ?? false,
      escape: () => latest.current.escape?.() ?? false,
      armed: () => latest.current.armed?.() ?? true,
    };
    return registerAeCard(card);
  }, []);
}
