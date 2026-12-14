import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_AGENT_TAB_HIDDEN_HINT,
  AE_FRAME_WAIT_MS,
  aeCaptureAgentTab,
  onAgentTabRevealRequest,
} from "./aeBrowserRevealAgentTab";
import { writeSessionWorkspaceState } from "./sessionWorkspaceState";

const AGENT = "agent-browser";
const ok = { ok: true, dataUrl: "data:image/png;base64,AAAA" };
const blank = { ok: true, dataUrl: "data:image/png;base64," };
const viewing = (id: string | null = "c1", alive = () => true) => ({ mounted: () => id, alive });
const showOther = () =>
  writeSessionWorkspaceState("c1", { openBrowsers: [AGENT, "t2"], selectedBrowserId: "t2" });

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
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
    expect(reveal).not.toHaveBeenCalled();
    off();
  });

  it("selects the agent tab first when the pane shows another tab", async () => {
    showOther();
    const order: string[] = [];
    const off = onAgentTabRevealRequest((id) => order.push(`reveal:${id}`));
    const capture = vi.fn(async () => {
      order.push("capture");
      return ok;
    });
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
    expect(order).toEqual(["reveal:c1", "capture"]);
    off();
  });

  it("captures a chat that is not on screen directly, with no switch", async () => {
    showOther();
    const reveal = vi.fn();
    const off = onAgentTabRevealRequest(reveal);
    const capture = vi.fn().mockResolvedValue(ok);
    expect(await aeCaptureAgentTab(capture, "c1", viewing("c2"), AGENT)).toEqual(ok);
    expect(reveal).not.toHaveBeenCalled();
    off();
  });

  it("skips the reveal when the user switched chats during the waits, then capture directly", async () => {
    showOther();
    let mounted = "c1";
    const reveal = vi.fn();
    const off = onAgentTabRevealRequest(reveal);
    const capture = vi.fn().mockRejectedValueOnce(new Error("UnknownVizError"));
    capture.mockResolvedValue(ok);
    const p = aeCaptureAgentTab(
      capture,
      "c1",
      { mounted: () => mounted, alive: () => true },
      AGENT,
    );
    mounted = "c2";
    expect(await p).toEqual(ok);
    expect(reveal).toHaveBeenCalledTimes(1);
    off();
  });

  it("re-selects the agent tab before the retry", async () => {
    showOther();
    const reveal = vi.fn();
    const off = onAgentTabRevealRequest(reveal);
    const capture = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(ok);
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
    expect(reveal).toHaveBeenCalledTimes(2);
    off();
  });

  it("stops without capturing once the relay unmounted", async () => {
    showOther();
    const capture = vi.fn().mockResolvedValue(ok);
    const r = await aeCaptureAgentTab(
      capture,
      "c1",
      viewing("c1", () => false),
      AGENT,
    );
    expect(r.ok).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });

  it("still captures when animation frames never fire", async () => {
    showOther();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const capture = vi.fn().mockResolvedValue(ok);
    const started = Date.now();
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
    expect(Date.now() - started).toBeLessThan(AE_FRAME_WAIT_MS * 4);
  });

  it("retries once on a blank capture after a reveal", async () => {
    showOther();
    const capture = vi.fn().mockResolvedValueOnce(blank).mockResolvedValue(ok);
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("keeps the underlying error and adds the agent tab hint when both attempts fail", async () => {
    showOther();
    const capture = vi.fn().mockRejectedValue(new Error("UnknownVizError"));
    const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("UnknownVizError");
    expect(r.error).toContain(AE_AGENT_TAB_HIDDEN_HINT);
  });

  it("passes a plain failure through when no switch was needed", async () => {
    const capture = vi.fn().mockResolvedValue({ ok: false, error: "No browser open" });
    expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual({
      ok: false,
      error: "No browser open",
    });
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
