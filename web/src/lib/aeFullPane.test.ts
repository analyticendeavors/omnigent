import { describe, expect, it } from "vitest";
import { aeChatColumn } from "./aeFullPane";

describe("aeChatColumn", () => {
  it("is the nearest box holding the chat header, or null", () => {
    document.body.innerHTML =
      '<main id="col"><header class="chat-header"></header><form><div id="tray"></div></form></main>';
    expect(aeChatColumn(document.getElementById("tray")!)).toBe(document.getElementById("col"));
    document.body.innerHTML = '<div id="alone"></div>';
    expect(aeChatColumn(document.getElementById("alone")!)).toBeNull();
  });
});
