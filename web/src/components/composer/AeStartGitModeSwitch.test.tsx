// The New session strip's Git mode switch: a radiogroup that starts on Ask, moves with the
// arrow keys, says each mode's full name and hint, and gives up words as the strip narrows.

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import {
  aeGitModeQueryKey,
  AE_GIT_MODE_HINTS,
  AE_GIT_MODE_LABELS,
  AE_GIT_MODES,
  type AeGitMode,
  fetchAeGitMode,
} from "@/lib/aeGitMode";
import {
  AE_START_GIT_MODE_WAIT_MS,
  aeApplyStartGitMode,
  useAeStartGitMode,
} from "@/lib/aeStartGitMode";
import { aeFitStartStrip } from "@/lib/aeStartStripFit";
import { AeStartGitModeSwitch } from "./AeStartGitModeSwitch";

function Strip({
  onPick,
  disabled = false,
}: {
  onPick?: (m: AeGitMode) => void;
  disabled?: boolean;
}) {
  const [mode, setMode] = useState<AeGitMode>("ask");
  return (
    <AeStartGitModeSwitch
      mode={mode}
      disabled={disabled}
      onPick={(next) => {
        onPick?.(next);
        setMode(next);
      }}
    />
  );
}
const radio = (mode: AeGitMode) => screen.getByRole("radio", { name: AE_GIT_MODE_LABELS[mode] });

afterEach(cleanup);

describe("AeStartGitModeSwitch", () => {
  it("is a named radiogroup on Ask with full mode names and short words", () => {
    render(<Strip />);
    expect(screen.getByRole("radiogroup", { name: "Git mode for the new chat" })).toBeVisible();
    expect(radio("ask")).toBeChecked();
    expect(radio("ask")).toHaveAttribute("tabindex", "0");
    expect(radio("main")).toHaveAttribute("tabindex", "-1");
    expect(AE_GIT_MODES.map((mode) => radio(mode).textContent)).toEqual([
      "Ask me",
      "When ready",
      "Through to main",
    ]);
  });

  it("picks on click", () => {
    const onPick = vi.fn();
    render(<Strip onPick={onPick} />);
    fireEvent.click(radio("main"));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("main");
    expect(radio("main")).toBeChecked();
    expect(radio("ask")).not.toBeChecked();
  });

  it("moves the pick and the focus with the arrow keys, around the ends", () => {
    render(<Strip />);
    radio("ask").focus();
    fireEvent.keyDown(radio("ask"), { key: "ArrowRight" });
    expect(radio("ready")).toBeChecked();
    expect(radio("ready")).toHaveFocus();
    fireEvent.keyDown(radio("ready"), { key: "ArrowUp" });
    fireEvent.keyDown(radio("ask"), { key: "ArrowLeft" });
    expect(radio("main")).toBeChecked();
    expect(radio("main")).toHaveFocus();
    expect(radio("main")).toHaveAttribute("tabindex", "0");
  });

  it("shows the mode's hint on focus", async () => {
    render(<Strip />);
    fireEvent.focus(radio("ready"));
    expect(await screen.findByTestId("ae-start-git-mode-hint-ready")).toHaveTextContent(
      AE_GIT_MODE_HINTS.ready,
    );
  });

  it("takes no pick while the chat is being created", () => {
    const onPick = vi.fn();
    render(<Strip onPick={onPick} disabled />);
    for (const mode of AE_GIT_MODES) expect(radio(mode)).toBeDisabled();
    fireEvent.click(radio("main"));
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("aeFitStartStrip", () => {
  const SWITCH = { full: 370, picked: 147, icons: 101 } as const;
  /** A strip of `width` px holding one chip per name width, each with 42px of icon and padding. */
  function strip(width: number, names: number[]) {
    const size = (el: HTMLElement, key: string, get: () => number) =>
      Object.defineProperty(el, key, { get, configurable: true });
    const bar = document.createElement("div");
    size(bar, "clientWidth", () => width);
    const labels = names.map((name) => {
      const chip = document.createElement("button");
      const label = document.createElement("span");
      label.dataset.workspaceCollapseLabel = "";
      size(label, "scrollWidth", () => name);
      size(label, "clientWidth", () => name);
      size(chip, "offsetWidth", () => 42 + name);
      chip.append(label);
      bar.append(chip);
      return label;
    });
    const root = document.createElement("div");
    size(root, "offsetWidth", () => SWITCH[root.dataset.tier as keyof typeof SWITCH]);
    bar.append(root);
    aeFitStartStrip(bar, root);
    return { tier: root.dataset.tier, names: labels.map((label) => label.style.display), labels };
  }

  it("keeps every word while the names can still be read, truncated or not", () => {
    expect(strip(720, [24]).tier).toBe("full");
    expect(strip(560, [400, 400])).toMatchObject({ tier: "full", names: ["block", "block"] });
  });

  it("drops the unpicked words on a phone, then the pick's, then the names", () => {
    expect(strip(302, [24])).toMatchObject({ tier: "picked", names: ["block"] });
    expect(strip(302, [200, 200])).toMatchObject({ tier: "icons", names: ["block", "block"] });
    expect(strip(232, [200, 200])).toMatchObject({ tier: "icons", names: ["none", "none"] });
  });

  it("cuts only the long name, whichever comes first", () => {
    const widths = (names: number[]) =>
      strip(560, names).labels.map((label) => label.parentElement!.style.maxWidth);
    expect(widths([24, 400])).toEqual(["none", "122px"]);
    expect(widths([400, 24])).toEqual(["122px", "none"]);
    expect(widths([400, 300])).toEqual(["94px", "94px"]);
  });
});

describe("useAeStartGitMode", () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  const visit = (scope: string) =>
    renderHook(({ at }) => useAeStartGitMode(at), { wrapper, initialProps: { at: scope } });
  /** A create that failed on `scope` with Through to main picked, its screen already closed. */
  function failedCreate(scope: string) {
    const closing = visit(scope);
    act(() => closing.result.current.setMode("main"));
    const { giveBack } = closing.result.current;
    closing.unmount();
    giveBack();
  }
  const previous = window.location.href;
  afterEach(() => window.history.replaceState(null, "", previous));

  it("drops the pick for good when the project changes", () => {
    const { result, rerender } = visit("Alpha");
    act(() => result.current.setMode("main"));
    expect(result.current.mode).toBe("main");
    rerender({ at: "Beta" });
    expect(result.current.mode).toBe("ask");
    rerender({ at: "Alpha" });
    expect(result.current.mode).toBe("ask");
  });

  it("shows a returned pick on the first visit only", () => {
    failedCreate("Alpha");
    const first = visit("Alpha");
    expect(first.result.current.mode).toBe("main");
    first.unmount();
    expect(visit("Alpha").result.current.mode).toBe("ask");
  });

  it("drops a returned pick that lands on another project's page", () => {
    failedCreate("Alpha");
    const { result, rerender } = visit("");
    expect(result.current.mode).toBe("ask");
    rerender({ at: "Alpha" });
    expect(result.current.mode).toBe("ask");
  });

  it("drops a returned pick when the owner went elsewhere before a screen opened", () => {
    window.history.replaceState({ key: "sent-back" }, "");
    failedCreate("Alpha");
    window.history.replaceState({ key: "a-later-visit" }, "");
    expect(visit("Alpha").result.current.mode).toBe("ask");
    window.history.replaceState({ key: "sent-back" }, "");
    expect(visit("Alpha").result.current.mode).toBe("ask");
  });
});

describe("aeApplyStartGitMode", () => {
  const KEY = aeGitModeQueryKey("conv_new");
  const state = (mode: AeGitMode) => ({ mode, isDefault: false, leadId: null });
  const answer = (mode: AeGitMode) =>
    new Response(JSON.stringify({ mode, default: false, lead_id: null }));
  let client: QueryClient;
  let puts: { init: RequestInit; settle: (response: Response) => void }[];
  let gets: ((response: Response) => void)[];
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    client = new QueryClient();
    puts = [];
    gets = [];
    mocks.fetch.mockReset();
    mocks.fetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((settle) => {
          if (init.method === "PUT") puts.push({ init, settle });
          else gets.push(settle);
        }),
    );
  });
  afterEach(() => {
    client.clear();
    vi.useRealTimers();
  });
  /** The running chat's chip: its first read goes out at once. */
  const openChip = () =>
    new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => fetchAeGitMode("conv_new"),
      retry: false,
    }).subscribe(() => {});

  it("keeps an answer inside the wait, whatever an older read says later", async () => {
    openChip();
    const applied = aeApplyStartGitMode(client, "conv_new", "main");
    await tick();
    expect(gets).toHaveLength(1);
    puts[0].settle(answer("main"));
    await applied;
    expect(client.getQueryData(KEY)).toEqual(state("main"));
    gets[0](answer("ask"));
    await tick();
    expect(client.getQueryData(KEY)).toEqual(state("main"));
  });

  it("aborts the write at the end of the wait and never keeps its late answer", async () => {
    const applied = aeApplyStartGitMode(client, "conv_new", "main");
    await tick(AE_START_GIT_MODE_WAIT_MS - 1);
    expect(puts[0].init.signal?.aborted).toBe(false);
    await tick(1);
    await applied;
    expect(puts[0].init.signal?.aborted).toBe(true);
    // The owner has since set the running chat to Ask on its chip.
    client.setQueryData(KEY, state("ask"));
    puts[0].settle(answer("main"));
    await tick();
    expect(client.getQueryData(KEY)).toEqual(state("ask"));
    expect(client.getQueryState(KEY)?.isInvalidated).toBe(true);
  });

  it("reads the server again after the wait, over a read from before the write", async () => {
    openChip();
    const applied = aeApplyStartGitMode(client, "conv_new", "main");
    await tick(AE_START_GIT_MODE_WAIT_MS);
    await applied;
    puts[0].settle(answer("main"));
    await tick();
    expect(gets).toHaveLength(2);
    gets[1](answer("ask")); // the server had not stored it yet
    gets[0](answer("ask"));
    await tick();
    expect(client.getQueryData(KEY)).toEqual(state("ask"));
    await tick(10_000);
    expect(gets).toHaveLength(3);
    gets[2](answer("main"));
    await tick();
    expect(client.getQueryData(KEY)).toEqual(state("main"));
  });
});
