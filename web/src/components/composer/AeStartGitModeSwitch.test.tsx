// The New session strip's Git mode switch: a radiogroup that starts on Ask, moves with the
// arrow keys, says each mode's full name and hint, and gives up words as the strip narrows.

import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import {
  aeGitModeQueryKey,
  AE_GIT_MODE_HINTS,
  AE_GIT_MODE_LABELS,
  AE_GIT_MODES,
  type AeGitMode,
} from "@/lib/aeGitMode";
import { AE_START_GIT_MODE_WAIT_MS, aeApplyStartGitMode } from "@/lib/aeStartGitMode";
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

describe("aeApplyStartGitMode", () => {
  it("hands the chip the server's answer, also one that lands after the wait", async () => {
    vi.useFakeTimers();
    try {
      const client = new QueryClient();
      let settle!: (response: Response) => void;
      mocks.fetch.mockReturnValue(
        new Promise((resolve) => {
          settle = resolve;
        }),
      );
      const applied = aeApplyStartGitMode(client, "conv_new", "main");
      await vi.advanceTimersByTimeAsync(AE_START_GIT_MODE_WAIT_MS);
      await applied;
      expect(client.getQueryData(aeGitModeQueryKey("conv_new"))).toBeUndefined();
      settle(new Response(JSON.stringify({ mode: "main", default: false, lead_id: null })));
      await vi.advanceTimersByTimeAsync(0);
      expect(client.getQueryData(aeGitModeQueryKey("conv_new"))).toEqual({
        mode: "main",
        isDefault: false,
        leadId: null,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
