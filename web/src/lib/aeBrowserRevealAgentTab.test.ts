import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_AGENT_TAB_HIDDEN_HINT,
  AE_CAPTURE_BUDGET_MS,
  AE_FRAME_WAIT_MS,
  aeCaptureAgentTab,
  aeResetBrowserHostActive,
  aeTrackBrowserHostActive,
  onAgentTabRevealRequest,
} from "./aeBrowserRevealAgentTab";
import { AE_BLANK_CAPTURE_ERROR } from "./aeBrowserTypedAction";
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
  afterEach(() => {
    vi.unstubAllGlobals();
    aeResetBrowserHostActive();
  });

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

  describe("blank captures (issue 905)", () => {
    const trackAttached = (id: string | null) => {
      let fire: ((p: { conversationId: string | null }) => void) | undefined;
      aeTrackBrowserHostActive({
        onBrowserHostActiveChanged: (cb) => {
          fire = cb;
          return () => {};
        },
      });
      fire?.({ conversationId: id });
    };

    it("retries a blank capture with no tab switch and returns the good image", async () => {
      const capture = vi.fn().mockResolvedValueOnce(blank).mockResolvedValue(ok);
      expect(await aeCaptureAgentTab(capture, "c1", viewing(), AGENT)).toEqual(ok);
      expect(capture).toHaveBeenCalledTimes(2);
    });

    it("returns the blank error with a diag line after 3 attempts", async () => {
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT);
      expect(capture).toHaveBeenCalledTimes(3);
      expect(r.ok).toBe(false);
      expect(r.error).toContain(AE_BLANK_CAPTURE_ERROR);
      expect(r.error).not.toContain("Screenshot failed");
      expect(r.error).toMatch(
        /\[diag attempts=3 len=22 attached=n\/a hasView=n\/a url=n\/a vis=\w+ focus=\w+ reattach=skipped\]$/,
      );
      expect(r.error).not.toContain("c1");
    });

    it("keeps the reveal hint and adds the diag line after a reveal", async () => {
      showOther();
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT);
      expect(capture).toHaveBeenCalledTimes(3);
      expect(r.error).toContain(AE_AGENT_TAB_HIDDEN_HINT);
      expect(r.error).toContain("[diag attempts=3");
    });

    it("re-attaches once when the chat is on screen and attached, and returns a good capture", async () => {
      trackAttached("c1");
      const capture = vi
        .fn()
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank)
        .mockResolvedValue(ok);
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(r).toEqual(ok);
      expect(setActive.mock.calls).toEqual([[null], ["c1"]]);
      expect(info).toHaveBeenCalledTimes(1);
      info.mockRestore();
    });

    it("reports reattach=blank when the re-attach capture is blank too", async () => {
      trackAttached("c1");
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: vi.fn().mockResolvedValue({ ok: true }),
        browserHasView: vi.fn().mockResolvedValue({ exists: true, url: "https://x.test/secret" }),
      });
      expect(capture).toHaveBeenCalledTimes(4);
      expect(r.error).toContain("attached=same hasView=yes url=yes");
      expect(r.error).toContain("reattach=blank]");
      expect(r.error).not.toContain("x.test");
    });

    it.each([
      ["a chat that is off screen", "c2", "c1"],
      ["another chat attached", "c1", "c2"],
      ["a detached shell", "c1", null],
    ])("never re-attaches for %s", async (_label, mounted, attached) => {
      trackAttached(attached);
      const setActive = vi.fn();
      const r = await aeCaptureAgentTab(
        vi.fn().mockResolvedValue(blank),
        "c1",
        viewing(mounted),
        AGENT,
        { browserSetActive: setActive },
      );
      expect(setActive).not.toHaveBeenCalled();
      expect(r.error).toContain("reattach=skipped");
    });

    it("never re-attaches when the attached chat is unknown", async () => {
      const setActive = vi.fn();
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive).not.toHaveBeenCalled();
      expect(r.error).toContain("attached=n/a");
    });

    it("does not throw when bridge methods are missing or throw", async () => {
      aeTrackBrowserHostActive({
        onBrowserHostActiveChanged: () => {
          throw new Error("boom");
        },
      });
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserHasView: vi.fn().mockRejectedValue(new Error("x")),
      });
      expect(r.error).toContain("attached=n/a hasView=n/a url=n/a");
    });

    it("stops without capturing again once the relay unmounts mid-retry", async () => {
      let alive = true;
      const capture = vi.fn(async () => {
        alive = false;
        return blank;
      });
      const r = await aeCaptureAgentTab(
        capture,
        "c1",
        viewing("c1", () => alive),
        AGENT,
      );
      expect(capture).toHaveBeenCalledTimes(1);
      expect(r).toEqual({ ok: false, error: "browser relay context changed" });
    });
  });

  describe("re-attach ownership and budget", () => {
    let fire: ((p: { conversationId: string | null }) => void) | undefined;
    const attachedTo = (id: string | null) => {
      aeTrackBrowserHostActive({
        onBrowserHostActiveChanged: (cb) => {
          fire = cb;
          return () => {};
        },
      });
      fire?.({ conversationId: id });
    };
    const run = (
      bridge: Parameters<typeof aeCaptureAgentTab>[4],
      v: ReturnType<typeof viewing> = viewing(),
      capture = vi.fn().mockResolvedValue(blank),
    ) => aeCaptureAgentTab(capture, "c1", v, AGENT, bridge);

    it("does not attach when the user switched chats during the detach", async () => {
      attachedTo("c1");
      let mounted = "c1";
      const setActive = vi.fn(async (id: string | null) => {
        if (id === null) {
          mounted = "c2";
          fire?.({ conversationId: null });
        }
        return { ok: true };
      });
      const r = await run(
        { browserSetActive: setActive },
        { mounted: () => mounted, alive: () => true },
      );
      expect(setActive.mock.calls).toEqual([[null]]);
      expect(r.error).toContain("reattach=skipped");
    });

    it("skips recovery when the pane switched tabs during the hasView await", async () => {
      attachedTo("c1");
      const setActive = vi.fn();
      const r = await run({
        browserSetActive: setActive,
        browserHasView: vi.fn(async () => {
          writeSessionWorkspaceState("c1", {
            openBrowsers: [AGENT, "t2"],
            selectedBrowserId: "t2",
          });
          return { exists: true };
        }),
      });
      expect(setActive).not.toHaveBeenCalled();
      expect(r.error).toContain("reattach=skipped");
    });

    it("does not attach after the relay unmounted mid-recovery", async () => {
      attachedTo("c1");
      let alive = true;
      const setActive = vi.fn(async () => {
        alive = false;
        return { ok: true };
      });
      await run(
        { browserSetActive: setActive },
        viewing("c1", () => alive),
      );
      expect(setActive.mock.calls).toEqual([[null]]);
    });

    it("tries the attach once more after a reject, and succeeds", async () => {
      attachedTo("c1");
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockRejectedValueOnce(new Error("x"))
        .mockResolvedValue({ ok: true });
      const capture = vi.fn().mockResolvedValue(blank);
      capture
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank);
      capture.mockResolvedValueOnce(ok);
      const r = await run({ browserSetActive: setActive }, viewing(), capture);
      expect(setActive.mock.calls).toEqual([[null], ["c1"], ["c1"]]);
      expect(r).toEqual(ok);
    });

    it("reports reattach=failed after ok:false twice", async () => {
      attachedTo("c1");
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValue({ ok: false });
      const r = await run({ browserSetActive: setActive });
      expect(setActive.mock.calls).toEqual([[null], ["c1"], ["c1"]]);
      expect(r.error).toContain("reattach=failed]");
    });

    it("does not continue after a failed detach", async () => {
      attachedTo("c1");
      const setActive = vi.fn().mockResolvedValue({ ok: false });
      const r = await run({ browserSetActive: setActive });
      expect(setActive.mock.calls).toEqual([[null]]);
      expect(r.error).toContain("reattach=failed]");
    });

    it("skips the second attach when ownership is lost after the first fails", async () => {
      attachedTo("c1");
      let mounted = "c1";
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockImplementationOnce(async () => {
          mounted = "c2";
          return { ok: false };
        });
      const r = await run(
        { browserSetActive: setActive },
        { mounted: () => mounted, alive: () => true },
      );
      expect(setActive.mock.calls).toEqual([[null], ["c1"]]);
      expect(r.error).toContain("reattach=failed]");
    });

    it("still re-attaches when the budget runs out during the detach, and captures no more", async () => {
      vi.useFakeTimers();
      try {
        attachedTo("c1");
        const setActive = vi.fn(async (id: string | null) => {
          if (id === null) {
            vi.setSystemTime(Date.now() + AE_CAPTURE_BUDGET_MS + 1);
            fire?.({ conversationId: null });
          }
          return { ok: true };
        });
        const capture = vi.fn().mockResolvedValue(blank);
        const pending = run({ browserSetActive: setActive }, viewing(), capture);
        await vi.advanceTimersByTimeAsync(3000);
        const r = await pending;
        expect(setActive.mock.calls).toEqual([[null], ["c1"]]);
        expect(capture).toHaveBeenCalledTimes(3);
        expect(r.error).toContain("reattach=nocapture]");
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops retrying and never re-attaches once the overall budget is spent", async () => {
      vi.useFakeTimers();
      try {
        attachedTo("c1");
        const setActive = vi.fn();
        const capture = vi.fn(async () => {
          vi.setSystemTime(Date.now() + AE_CAPTURE_BUDGET_MS + 1);
          return blank;
        });
        const r = await run({ browserSetActive: setActive }, viewing(), capture);
        expect(capture).toHaveBeenCalledTimes(1);
        expect(setActive).not.toHaveBeenCalled();
        expect(r.error).toContain("[diag attempts=1 ");
        expect(capture).toHaveBeenCalledWith({ deadlineAt: expect.any(Number) });
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
