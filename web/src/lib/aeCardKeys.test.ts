import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AeKeyEnv,
  type AeRegisteredCard,
  aeFocusAfterAnswer,
  aeKeyIntent,
  resolveAeCardKey,
} from "./aeCardKeys";

function key(k: string, extra: Partial<KeyboardEvent> = {}) {
  return {
    key: k,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    ...extra,
  };
}

function card(
  kind: AeRegisteredCard["kind"],
  opts: { main?: boolean; side?: boolean; armed?: boolean } = {},
) {
  const root = document.createElement("div");
  if (opts.main !== false) {
    const wrap = document.createElement("div");
    wrap.setAttribute("data-ae-question", "q");
    wrap.appendChild(root);
    if (opts.side) {
      document.body.appendChild(wrap);
    } else {
      const pane = document.createElement("div");
      pane.setAttribute("data-ae-main-chat", "");
      pane.appendChild(wrap);
      document.body.appendChild(pane);
    }
  } else {
    document.body.appendChild(root);
  }
  const tile = document.createElement("button");
  tile.setAttribute("data-ae-choice-index", "2");
  root.appendChild(tile);
  const reg: AeRegisteredCard = {
    kind,
    root: () => root,
    pick: vi.fn(() => true),
    enter: vi.fn(() => true),
    escape: vi.fn(() => true),
    armed: () => opts.armed ?? true,
    sent: () => true,
  };
  return { reg, root, tile };
}

function env(cards: AeRegisteredCard[], over: Partial<AeKeyEnv> = {}): AeKeyEnv {
  return {
    active: document.body,
    doc: document,
    overlayOpen: false,
    dockOpen: false,
    voiceOn: false,
    cards,
    inView: () => true,
    ...over,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("aeKeyIntent: the key matrix", () => {
  it.each([
    ["ctrl", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["alt", { altKey: true }],
    ["shift", { shiftKey: true }],
    ["repeat", { repeat: true }],
    ["defaultPrevented", { defaultPrevented: true }],
    ["IME composing", { isComposing: true }],
    ["IME keyCode 229", { keyCode: 229 }],
  ])("ignores a digit with %s", (_n, extra) => {
    expect(aeKeyIntent({ ...key("1"), ...extra })).toBeNull();
  });
  it("maps 1 to 4, Enter and Esc; 5 and letters are not ours", () => {
    expect(aeKeyIntent(key("3"))).toEqual({ type: "digit", n: 3 });
    expect(aeKeyIntent(key("Enter"))).toEqual({ type: "enter" });
    expect(aeKeyIntent(key("Escape"))).toEqual({ type: "escape" });
    expect(aeKeyIntent(key("5"))).toBeNull();
    expect(aeKeyIntent(key("a"))).toBeNull();
  });
});

describe("resolveAeCardKey: the ignore matrix", () => {
  it("acts for the newest main card with focus on the page", () => {
    const a = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg]))?.card).toBe(a.reg);
  });
  it("ignores focus in an input", () => {
    const a = card("question");
    const input = document.createElement("input");
    document.body.appendChild(input);
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: input }))).toBeNull();
  });
  it("ignores focus in a textarea (the composer reaches it)", () => {
    const a = card("question");
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: ta }))).toBeNull();
  });
  it("ignores focus in a select and an editable element", () => {
    const a = card("question");
    const sel = document.createElement("select");
    const ed = document.createElement("div");
    ed.contentEditable = "true";
    Object.defineProperty(ed, "isContentEditable", { value: true });
    document.body.append(sel, ed);
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: sel }))).toBeNull();
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: ed }))).toBeNull();
  });
  it("ignores focus on a control outside the owning card", () => {
    const a = card("question");
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: outside }))).toBeNull();
  });
  it("takes focus inside the card, on a radio input too", () => {
    const a = card("question");
    const radio = document.createElement("input");
    radio.type = "radio";
    a.root.appendChild(radio);
    expect(resolveAeCardKey(key("1"), env([a.reg], { active: radio }))?.card).toBe(a.reg);
  });
  it("ignores an open dialog, menu or listbox", () => {
    const a = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg], { overlayOpen: true }))).toBeNull();
  });
  it("ignores the open dock tray", () => {
    const a = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg], { dockOpen: true }))).toBeNull();
  });
  it("ignores Voice mode", () => {
    const a = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg], { voiceOn: true }))).toBeNull();
  });
  it("ignores a card inside the mis-tap guard window", () => {
    const a = card("question", { armed: false });
    expect(resolveAeCardKey(key("1"), env([a.reg]))).toBeNull();
    expect(resolveAeCardKey(key("Enter"), env([a.reg]))).toBeNull();
    expect(resolveAeCardKey(key("Escape"), env([a.reg]))).toBeNull();
  });
  it("leaves Enter on a focused button to the button", () => {
    const a = card("question");
    expect(resolveAeCardKey(key("Enter"), env([a.reg], { active: a.tile }))).toBeNull();
    expect(resolveAeCardKey(key("2"), env([a.reg], { active: a.tile }))?.card).toBe(a.reg);
  });
  it("two question cards in view: the page owns nothing; with one out of view, the other owns it", () => {
    const a = card("question");
    const b = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg, b.reg]))).toBeNull();
    const inView = (el: HTMLElement) => el !== b.root;
    expect(resolveAeCardKey(key("1"), env([a.reg, b.reg], { inView }))?.card).toBe(a.reg);
  });
  it("a permission or plan card never owns a page key, and does not count toward two cards", () => {
    const p = card("permission");
    const q = card("question");
    expect(resolveAeCardKey(key("1"), env([p.reg]))).toBeNull();
    expect(resolveAeCardKey(key("Escape"), env([p.reg]))).toBeNull();
    expect(resolveAeCardKey(key("1"), env([q.reg, p.reg]))?.card).toBe(q.reg);
    expect(resolveAeCardKey(key("1"), env([q.reg, p.reg], { active: p.tile }))?.card).toBe(p.reg);
  });
  it("focus after an answer: the message box only, never a card tile, and only from the page body", () => {
    const q = card("question");
    const composer = document.createElement("div");
    composer.setAttribute("data-composer-card", "");
    const ta = document.createElement("textarea");
    composer.appendChild(ta);
    document.body.appendChild(composer);
    expect(aeFocusAfterAnswer(env([q.reg]))).toBe(ta);
    expect(aeFocusAfterAnswer(env([q.reg], { active: q.tile }))).toBeNull();
  });
  it("focus after an answer skips a composer in a dialog or the side pane, even when first in the page", () => {
    const mk = (host: HTMLElement, name: string) => {
      const c = document.createElement("div");
      c.setAttribute("data-composer-card", "");
      const t = document.createElement("textarea");
      t.setAttribute("aria-label", name);
      c.appendChild(t);
      host.appendChild(c);
      document.body.appendChild(host);
      return t;
    };
    const side = document.createElement("div");
    side.setAttribute("data-ae-side-pane", "");
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    mk(side, "side");
    mk(dlg, "dialog");
    const main = mk(document.createElement("div"), "main");
    expect(aeFocusAfterAnswer(env([]))).toBe(main);
  });
  it("a card in a side pane (outside the main chat) takes no page key", () => {
    const side = card("question", { side: true });
    expect(resolveAeCardKey(key("1"), env([side.reg]))).toBeNull();
    expect(resolveAeCardKey(key("1"), env([side.reg], { active: side.tile }))?.card).toBe(side.reg);
  });
  it("focus inside the older card makes that card the owner", () => {
    const a = card("question");
    const b = card("question");
    expect(resolveAeCardKey(key("1"), env([a.reg, b.reg], { active: a.tile }))?.card).toBe(a.reg);
  });
  it("a dock or Inbox card takes keys only with focus inside it", () => {
    const d = card("question", { main: false });
    expect(resolveAeCardKey(key("1"), env([d.reg]))).toBeNull();
    expect(resolveAeCardKey(key("1"), env([d.reg], { active: d.tile }))?.card).toBe(d.reg);
  });
});
