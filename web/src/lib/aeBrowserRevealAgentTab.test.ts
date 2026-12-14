import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_AGENT_TAB_HIDDEN_ERROR,
  AE_OTHER_CHAT_ON_SCREEN_ERROR,
  aeCaptureAgentTab,
  onAgentTabRevealRequest,
} from "./aeBrowserRevealAgentTab";
import { writeSessionWorkspaceState } from "./sessionWorkspaceState";

const AGENT = "agent-browser";
const ok = { ok: true, dataUrl: "data:image/png;base64,AAAA" };

describe("aeCaptureAgentTab", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 0));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("captures without switching when the agent tab is shown", async () => {
    writeSessionWorkspaceState("c1", { openBrowsers: [AGENT], selectedBrowserId: AGENT });
    const reveal = vi.fn();
    const off = onAgentTabRevealRequest(reveal);
    const capture = vi.fn().mockResolvedValue(ok);
    expect(await aeCaptureAgentTab(capture, "c1", "c1", AGENT)).toEqual(ok);
    expect(reveal).not.toHaveBeenCalled();
    off();
  });

  it("selects the agent tab first when the pane shows another tab", async () => {
    writeSessionWorkspaceState("c1", { openBrowsers: [AGENT, "t2"], selectedBrowserId: "t2" });
    const order: string[] = [];
    const off = onAgentTabRevealRequest((id) => order.push(`reveal:${id}`));
    const capture = vi.fn(async () => {
      order.push("capture");
      return ok;
    });
    expect(await aeCaptureAgentTab(capture, "c1", "c1", AGENT)).toEqual(ok);
    expect(order).toEqual(["reveal:c1", "capture"]);
    off();
  });

  it("retries once, then names the hidden agent tab", async () => {
    writeSessionWorkspaceState("c1", { openBrowsers: [AGENT, "t2"], selectedBrowserId: "t2" });
    const capture = vi.fn().mockRejectedValue(new Error("UnknownVizError"));
    const r = await aeCaptureAgentTab(capture, "c1", "c1", AGENT);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ ok: false, error: AE_AGENT_TAB_HIDDEN_ERROR });
  });

  it("returns a clear error for a chat that is not on screen, with no switch", async () => {
    writeSessionWorkspaceState("c1", { openBrowsers: [AGENT, "t2"], selectedBrowserId: "t2" });
    const reveal = vi.fn();
    const off = onAgentTabRevealRequest(reveal);
    const capture = vi.fn();
    const r = await aeCaptureAgentTab(capture, "c1", "c2", AGENT);
    expect(r).toEqual({ ok: false, error: AE_OTHER_CHAT_ON_SCREEN_ERROR });
    expect(capture).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    off();
  });

  it("passes a plain failure through when no switch was needed", async () => {
    const capture = vi.fn().mockResolvedValue({ ok: false, error: "No browser open" });
    expect(await aeCaptureAgentTab(capture, "c1", "c1", AGENT)).toEqual({
      ok: false,
      error: "No browser open",
    });
  });
});
