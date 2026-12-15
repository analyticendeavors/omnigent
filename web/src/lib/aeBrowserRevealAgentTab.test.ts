import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_AGENT_TAB_HIDDEN_HINT,
  AE_CAPTURE_ATTEMPT_MS,
  AE_CAPTURE_BUDGET_MS,
  AE_CAPTURE_ERROR_KEEP_MS,
  AE_FRAME_WAIT_MS,
  aeCaptureAgentTab,
  aeResetBrowserHostActive,
  aeResetCaptureError,
  aeTrackBrowserHostActive,
  onAgentTabRevealRequest,
} from "./aeBrowserRevealAgentTab";
import { AE_BLANK_CAPTURE_ERROR } from "./aeBrowserTypedAction";
import { writeSessionWorkspaceState } from "./sessionWorkspaceState";

const AGENT = "agent-browser";
const ok = { ok: true, dataUrl: "data:image/png;base64,AAAA" };
const blank = { ok: true, dataUrl: "data:image/png;base64," };
const viewing = (id: string | null = "c1", alive = () => true) => ({ mounted: () => id, alive });
/** Mount a Browser pane marker for this chat, as BrowserPane renders it. */
const mountPane = (id = "c1") => {
  const el = document.createElement("div");
  el.setAttribute("data-browser-pane-conversation", id);
  el.setAttribute("data-browser-pane-active", "true");
  el.getClientRects = () => [{ width: 10, height: 10 }] as unknown as DOMRectList;
  document.body.appendChild(el);
  return el;
};
/** setActive calls after the pre-capture attach (the first call when a pane is mounted). */
const recoveryCalls = (fn: { mock: { calls: unknown[][] } }, initial = true) => {
  if (initial) expect(fn.mock.calls[0]).toEqual(["c1"]);
  return initial ? fn.mock.calls.slice(1) : fn.mock.calls;
};
const showOther = () =>
  writeSessionWorkspaceState("c1", { openBrowsers: [AGENT, "t2"], selectedBrowserId: "t2" });

describe("aeCaptureAgentTab", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 0));
  });
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    aeResetBrowserHostActive();
    aeResetCaptureError();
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
    mountPane();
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

  describe("captures that never finish (issue 905)", () => {
    /** The server stops waiting for a claimed browser action after 30 s. */
    const SERVER_ACTION_TIMEOUT_MS = 30_000;
    const hang = () => new Promise<typeof ok>(() => {});
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    /** Run one call to its end on the fake clock; returns the result and the time it took. */
    const timed = async (
      capture: () => Promise<{ ok: boolean; dataUrl?: string; error?: string }>,
      id = "c1",
    ) => {
      const start = Date.now();
      const p = aeCaptureAgentTab(capture, id, viewing(id), AGENT).then((r) => ({
        r,
        ms: Date.now() - start,
      }));
      await vi.advanceTimersByTimeAsync(SERVER_ACTION_TIMEOUT_MS);
      return p;
    };

    it("ends a hung capture at the attempt limit and names the earlier error", async () => {
      const capture = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: "UnknownVizError" })
        .mockImplementation(hang);
      expect((await timed(capture)).r).toEqual({ ok: false, error: "UnknownVizError" });
      for (const _call of ["second", "third"]) {
        // oxlint-disable-next-line no-await-in-loop -- the calls are sequential by design
        const { r, ms } = await timed(capture);
        expect(ms).toBe(AE_CAPTURE_ATTEMPT_MS);
        expect(r.error).toContain("did not finish the screenshot within 5 s");
        expect(r.error).toContain("UnknownVizError");
      }
      expect(capture).toHaveBeenCalledTimes(3);
    });

    it("keeps the real error when the retry after a reveal hangs", async () => {
      showOther();
      const capture = vi
        .fn()
        .mockRejectedValueOnce(new Error("UnknownVizError"))
        .mockImplementation(hang);
      const { r, ms } = await timed(capture);
      expect(r.error).toContain("UnknownVizError");
      expect(ms).toBeLessThan(AE_CAPTURE_BUDGET_MS);
      expect(capture).toHaveBeenCalledTimes(2);
    });

    it("does not retry a hung capture after a reveal", async () => {
      showOther();
      const capture = vi.fn().mockImplementation(hang);
      const { r } = await timed(capture);
      expect(r.error).toContain("did not finish the screenshot");
      expect(r.error).not.toContain("An earlier capture");
      expect(r.error).not.toContain(AE_AGENT_TAB_HIDDEN_HINT);
      expect(capture).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the 0.25 shell", "the page didn't respond before the action's time ran out.", 1],
      ["aeBrowserCapture.js", "screenshot timed out after 5 s: the view did not paint.", 500],
    ])("reads the timeout text of %s as a hang, with no retry", async (_label, error, early) => {
      showOther();
      const capture = vi.fn(
        (opts?: { deadlineAt?: number }) =>
          new Promise<{ ok: boolean; error: string }>((resolve) => {
            setTimeout(
              () => resolve({ ok: false, error }),
              (opts?.deadlineAt ?? 0) - Date.now() - early,
            );
          }),
      );
      const { r } = await timed(capture);
      expect(r.error).toContain("did not finish the screenshot");
      expect(capture).toHaveBeenCalledTimes(1);
      // The timeout text is not an error worth naming later.
      expect((await timed(vi.fn(hang))).r.error).not.toContain("An earlier capture");
    });

    it("keeps each chat's error when another chat captures or fails", async () => {
      const viz = vi.fn().mockResolvedValue({ ok: false, error: "UnknownVizError" });
      const other = vi.fn().mockResolvedValue({ ok: false, error: "OtherError" });
      await timed(viz);
      await timed(other, "c2");
      const first = (await timed(vi.fn(hang))).r.error;
      expect(first).toContain("UnknownVizError");
      expect(first).not.toContain("OtherError");
      await timed(vi.fn().mockResolvedValue(ok), "c2");
      expect((await timed(vi.fn(hang))).r.error).toContain("UnknownVizError");
      expect((await timed(vi.fn(hang), "c2")).r.error).not.toContain("An earlier capture");
    });

    it("stops naming an old error", async () => {
      await timed(vi.fn().mockResolvedValue({ ok: false, error: "UnknownVizError" }));
      await vi.advanceTimersByTimeAsync(AE_CAPTURE_ERROR_KEEP_MS);
      expect((await timed(vi.fn(hang))).r.error).not.toContain("UnknownVizError");
    });

    it("ignores the late answer of a capture it gave up on", async () => {
      const late = () =>
        new Promise<{ ok: boolean; error: string }>((resolve) => {
          setTimeout(() => resolve({ ok: false, error: "LateError" }), AE_CAPTURE_ATTEMPT_MS * 2);
        });
      await timed(late);
      expect((await timed(vi.fn(hang))).r.error).not.toContain("LateError");
    });

    it.each([
      ["hung", "did not finish the screenshot", hang],
      ["error", "UnknownVizError", () => Promise.reject(new Error("UnknownVizError"))],
    ])("reports reattach=%s, not a blank image", async (label, text, recovery) => {
      mountPane();
      const capture = vi
        .fn()
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank)
        .mockResolvedValueOnce(blank)
        .mockImplementation(recovery);
      const p = aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: vi.fn().mockResolvedValue({ ok: true }),
      });
      await vi.advanceTimersByTimeAsync(SERVER_ACTION_TIMEOUT_MS);
      const r = await p;
      expect(capture).toHaveBeenCalledTimes(4);
      expect(r.error).toContain(text);
      expect(r.error).toContain(`reattach=${label}`);
      expect(r.error).not.toContain(AE_BLANK_CAPTURE_ERROR);
    });

    it("forgets the earlier error after a good capture", async () => {
      const capture = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: "UnknownVizError" })
        .mockResolvedValueOnce(ok)
        .mockImplementation(hang);
      await timed(capture);
      expect((await timed(capture)).r).toEqual(ok);
      expect((await timed(capture)).r.error).not.toContain("UnknownVizError");
    });
  });

  describe("blank captures (issue 905)", () => {
    beforeEach(() => mountPane());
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
        /\[diag attempts=3 len=22 attached=n\/a hasView=n\/a url=n\/a vis=\w+ focus=\w+ reattach=skipped pane=same set=skipped mounted=same\]$/,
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
      expect(recoveryCalls(setActive)).toEqual([[null], ["c1"]]);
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
      expect(r.error).toContain("reattach=blank pane=same set=ok mounted=same]");
      expect(r.error).not.toContain("x.test");
    });

    it.each([
      ["a chat that is off screen", "c2", "c1", false],
      ["another chat attached", "c1", "c2", true],
    ])("never re-attaches for %s", async (_label, mounted, attached, initial) => {
      trackAttached(attached);
      const setActive = vi.fn();
      const r = await aeCaptureAgentTab(
        vi.fn().mockResolvedValue(blank),
        "c1",
        viewing(mounted),
        AGENT,
        { browserSetActive: setActive },
      );
      expect(recoveryCalls(setActive, initial)).toEqual([]);
      expect(r.error).toContain("reattach=skipped");
    });

    it.each([
      ["unknown", undefined],
      ["none", null],
    ])("recovery attaches directly, no detach, when attached is %s", async (label, attached) => {
      if (attached !== undefined) trackAttached(attached);
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive.mock.calls).toEqual([["c1"], ["c1"]]);
      expect(r.error).toContain(`attached=${label === "unknown" ? "n/a" : "none"}`);
      expect(r.error).toContain("reattach=blank");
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
    beforeEach(() => mountPane());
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
      expect(recoveryCalls(setActive)).toEqual([[null]]);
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
      expect(recoveryCalls(setActive)).toEqual([]);
      expect(r.error).toContain("reattach=skipped");
    });

    it("does not attach after the relay unmounted mid-recovery", async () => {
      attachedTo("c1");
      let alive = true;
      const setActive = vi.fn(async (id: string | null) => {
        if (id === null) alive = false;
        return { ok: true };
      });
      await run(
        { browserSetActive: setActive },
        viewing("c1", () => alive),
      );
      expect(recoveryCalls(setActive)).toEqual([[null]]);
    });

    it("tries the attach once more after a reject, and succeeds", async () => {
      attachedTo("c1");
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true }) // pre-capture attach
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
      expect(recoveryCalls(setActive)).toEqual([[null], ["c1"], ["c1"]]);
      expect(r).toEqual(ok);
    });

    it("reports reattach=failed after ok:false twice", async () => {
      attachedTo("c1");
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true }) // pre-capture attach
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValue({ ok: false });
      const r = await run({ browserSetActive: setActive });
      expect(recoveryCalls(setActive)).toEqual([[null], ["c1"], ["c1"]]);
      expect(r.error).toContain("reattach=failed pane=");
    });

    it("does not continue after a failed detach", async () => {
      attachedTo("c1");
      const setActive = vi.fn().mockResolvedValue({ ok: false });
      const r = await run({ browserSetActive: setActive });
      expect(recoveryCalls(setActive)).toEqual([[null]]);
      expect(r.error).toContain("reattach=failed pane=");
    });

    it("skips the second attach when ownership is lost after the first fails", async () => {
      attachedTo("c1");
      let mounted = "c1";
      const setActive = vi
        .fn()
        .mockResolvedValueOnce({ ok: true }) // pre-capture attach
        .mockResolvedValueOnce({ ok: true })
        .mockImplementationOnce(async () => {
          mounted = "c2";
          return { ok: false };
        });
      const r = await run(
        { browserSetActive: setActive },
        { mounted: () => mounted, alive: () => true },
      );
      expect(recoveryCalls(setActive)).toEqual([[null], ["c1"]]);
      expect(r.error).toContain("reattach=failed pane=");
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
        expect(recoveryCalls(setActive)).toEqual([[null], ["c1"]]);
        expect(capture).toHaveBeenCalledTimes(3);
        expect(r.error).toContain("reattach=nocapture pane=");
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
        const pending = run({ browserSetActive: setActive }, viewing(), capture);
        await vi.advanceTimersByTimeAsync(3000);
        const r = await pending;
        expect(capture).toHaveBeenCalledTimes(1);
        expect(recoveryCalls(setActive)).toEqual([]);
        expect(r.error).toContain("[diag attempts=1 ");
        expect(capture).toHaveBeenCalledWith({ deadlineAt: expect.any(Number) });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("attach before capture (issue 905)", () => {
    const agentShown = () =>
      writeSessionWorkspaceState("c1", { openBrowsers: [AGENT], selectedBrowserId: AGENT });
    const setActiveOk = () => vi.fn().mockResolvedValue({ ok: true });

    it("pane=same attaches the view before the first capture", async () => {
      mountPane();
      agentShown();
      const order: string[] = [];
      const setActive = vi.fn(async (id: string | null) => {
        order.push(`set:${id}`);
        return { ok: true };
      });
      const capture = vi.fn(async () => {
        order.push("capture");
        return ok;
      });
      expect(
        await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, { browserSetActive: setActive }),
      ).toEqual(ok);
      expect(order).toEqual(["set:c1", "capture"]);
    });

    it.each([
      ["other", "c9"],
      ["none", null],
    ])("pane=%s never attaches and fails fast after one blank capture", async (rel, mark) => {
      if (mark) mountPane(mark);
      const setActive = setActiveOk();
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive).not.toHaveBeenCalled();
      expect(capture).toHaveBeenCalledTimes(1);
      expect(r.ok).toBe(false);
      expect(r.error).toContain("not shown in any Browser pane");
      expect(r.error).toContain(`pane=${rel} set=skipped mounted=same]`);
      expect(r.error).not.toContain("c1");
    });

    it("pane=none with a non-blank capture of an off-screen chat still succeeds", async () => {
      const capture = vi.fn().mockResolvedValue(ok);
      expect(await aeCaptureAgentTab(capture, "c1", viewing("c2"), AGENT)).toEqual(ok);
    });

    it("fails fast when the relay shows another chat and the pane is not this chat's", async () => {
      mountPane("c2");
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing("c2"), AGENT);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(r.error).toContain("pane=other set=skipped mounted=other]");
    });

    it("does not attach when the pane shows another tab", async () => {
      mountPane();
      showOther();
      const setActive = setActiveOk();
      await aeCaptureAgentTab(vi.fn().mockResolvedValue(ok), "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive).not.toHaveBeenCalled();
    });

    it.each([
      ["ok:false", () => vi.fn().mockResolvedValue({ ok: false })],
      ["a rejection", () => vi.fn().mockRejectedValue(new Error("x"))],
    ])("reports set=err on %s and still captures", async (_l, make) => {
      mountPane();
      agentShown();
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserSetActive: make(),
      });
      expect(r.error).toContain("set=err mounted=same]");
    });

    it("reports set=skipped when the bridge has no browserSetActive", async () => {
      mountPane();
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT);
      expect(r.error).toContain("pane=same set=skipped mounted=same]");
    });
  });
  describe("pane ownership read fresh (fix round 1)", () => {
    const calls = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls;
    const agentShown = () =>
      writeSessionWorkspaceState("c1", { openBrowsers: [AGENT], selectedBrowserId: AGENT });
    const track = () => {
      let fire: ((p: { conversationId: string | null }) => void) | undefined;
      aeTrackBrowserHostActive({
        onBrowserHostActiveChanged: (cb) => {
          fire = cb;
          return () => {};
        },
      });
      return (id: string | null) => fire?.({ conversationId: id });
    };

    it.each([
      ["an inactive pane", (el: HTMLElement) => el.removeAttribute("data-browser-pane-active")],
      [
        "a zero-size pane",
        (el: HTMLElement) => {
          el.getClientRects = () => [] as unknown as DOMRectList;
        },
      ],
      [
        "a pane in a closed rail",
        (el: HTMLElement) => {
          const rail = document.createElement("div");
          rail.setAttribute("data-state", "closed");
          document.body.appendChild(rail);
          rail.appendChild(el);
        },
      ],
      [
        "an aria-hidden pane",
        (el: HTMLElement) => {
          const rail = document.createElement("div");
          rail.setAttribute("aria-hidden", "true");
          document.body.appendChild(rail);
          rail.appendChild(el);
        },
      ],
    ])("%s never attaches and fails fast", async (_l, hide) => {
      hide(mountPane());
      agentShown();
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const capture = vi.fn().mockResolvedValue(blank);
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive).not.toHaveBeenCalled();
      expect(capture).toHaveBeenCalledTimes(1);
      expect(r.error).toContain("pane=none set=skipped");
    });

    it("a hidden matching marker never wins over a visible pane of another chat", async () => {
      mountPane("c1").removeAttribute("data-browser-pane-active");
      mountPane("c9");
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(setActive).not.toHaveBeenCalled();
      expect(r.error).toContain("pane=other set=skipped");
    });

    it("stops recovery attaches when the pane is removed during the first capture", async () => {
      const el = mountPane();
      agentShown();
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const capture = vi.fn(async () => {
        el.remove();
        return blank;
      });
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(calls(setActive)).toEqual([["c1"]]);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(r.error).toContain("not shown in any Browser pane");
      expect(r.error).toContain("pane=none set=ok");
    });

    it("goes the attach and retry path when the pane appears during the first capture", async () => {
      const setActive = vi.fn().mockResolvedValue({ ok: true });
      const capture = vi.fn(async () => {
        if (!document.querySelector("[data-browser-pane-conversation]")) mountPane();
        return blank;
      });
      const r = await aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(capture.mock.calls.length).toBeGreaterThan(1);
      expect(calls(setActive)).toEqual([["c1"]]);
      expect(r.error).not.toContain("not shown in any Browser pane");
      expect(r.error).toContain("reattach=blank pane=same set=skipped");
    });

    it("detaches when ownership is lost after the pre-capture attach and this chat is attached", async () => {
      const fire = track();
      const el = mountPane();
      agentShown();
      const setActive = vi.fn(async (id: string | null) => {
        if (id === "c1") {
          fire("c1");
          el.remove();
        }
        return { ok: true };
      });
      const r = await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(calls(setActive)).toEqual([["c1"], [null]]);
      expect(r.error).toContain("pane=none");
    });

    it("does not detach when ownership is lost but another chat is attached", async () => {
      const fire = track();
      const el = mountPane();
      agentShown();
      const setActive = vi.fn(async (id: string | null) => {
        if (id === "c1") {
          fire("c2");
          el.remove();
        }
        return { ok: true };
      });
      await aeCaptureAgentTab(vi.fn().mockResolvedValue(blank), "c1", viewing(), AGENT, {
        browserSetActive: setActive,
      });
      expect(calls(setActive)).toEqual([["c1"]]);
    });

    it("direct recovery attach does not run once the budget is spent", async () => {
      vi.useFakeTimers();
      try {
        mountPane();
        const setActive = vi.fn().mockResolvedValue({ ok: true });
        const capture = vi.fn(async () => {
          vi.setSystemTime(Date.now() + AE_CAPTURE_BUDGET_MS + 1);
          return blank;
        });
        const pending = aeCaptureAgentTab(capture, "c1", viewing(), AGENT, {
          browserSetActive: setActive,
        });
        await vi.advanceTimersByTimeAsync(3000);
        const r = await pending;
        expect(calls(setActive)).toEqual([["c1"]]);
        expect(r.error).toContain("reattach=skipped");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
