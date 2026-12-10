import { describe, expect, it } from "vitest";
import { aeChatColumn, aeChatHeaderBottom, aeFullPaneHeight } from "./aeFullPane";

describe("aeFullPaneHeight", () => {
  it("fills from under the header to the bar, less the gap and the tray's chrome", () => {
    // A 390x844 phone: header bottom 56, bar top 760, 5 px of tray chrome.
    expect(aeFullPaneHeight(760, 56, 5)).toBe(695);
  });

  it("keeps a floor, and waits for a measured bar", () => {
    expect(aeFullPaneHeight(120, 100, 5)).toBe(96);
    expect(aeFullPaneHeight(0, 56, 5)).toBeNull();
  });
});

describe("aeChatHeaderBottom", () => {
  it("finds the nearest chat header up the tree, or 0 without one", () => {
    document.body.innerHTML =
      '<div><header class="chat-header"></header><form><div id="tray"></div></form></div>';
    const header = document.querySelector(".chat-header")!;
    header.getBoundingClientRect = () => ({ bottom: 56 }) as DOMRect;
    expect(aeChatHeaderBottom(document.getElementById("tray")!)).toBe(56);
    document.body.innerHTML = '<div id="alone"></div>';
    expect(aeChatHeaderBottom(document.getElementById("alone")!)).toBe(0);
  });
});

describe("aeChatColumn", () => {
  it("is the nearest box holding the chat header, or null", () => {
    document.body.innerHTML =
      '<main id="col"><header class="chat-header"></header><form><div id="tray"></div></form></main>';
    expect(aeChatColumn(document.getElementById("tray")!)).toBe(document.getElementById("col"));
    document.body.innerHTML = '<div id="alone"></div>';
    expect(aeChatColumn(document.getElementById("alone")!)).toBeNull();
  });
});
