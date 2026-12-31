// Tests for the composer's split chip: the Git half reads the chat's mode, sets it with the
// browser's cookie (never a bearer header), shows the server's refusal, and a helper chat shows
// its lead's mode read only. Without a Git mode the permission chip renders alone.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));

import { AeComposerModeSplit } from "./AeGitModeChip";
import {
  aeGitModeQueryKey,
  AE_GIT_MODE_CHILD_NOTE,
  AE_GIT_MODE_FOOTER,
  AE_GIT_MODE_HINTS,
  AE_GIT_MODES,
} from "@/lib/aeGitMode";

const SESSION = "s".repeat(32);
const URL = `/v1/ae/sessions/${SESSION}/git-mode`;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let current: Record<string, unknown> = { mode: "ready", default: false, lead_id: null };
let refuse: { status: number; body: unknown } | null = null;
// The chat's tracked pull requests and the ones the store holds a Merge for me yes on.
let tracked: string[] = [];
const yeses = new Map<string, string>();
const HEAD = "4f2a9c1d0123456789abcdef0123456789abcdef";
const GITHUB_INFO = `/v1/sessions/${SESSION}/resources/github`;

function route(url: string, init?: RequestInit): Response {
  if (url === GITHUB_INFO) {
    return json(200, {
      object: "session.github.info",
      available: true,
      tracking_available: true,
      prs: tracked.map((pr) => ({
        url: pr,
        host: "github.com",
        repository: pr.split("/").slice(3, 5).join("/"),
        number: Number(pr.split("/").pop()),
        relationship: "created",
      })),
    });
  }
  if (url.startsWith("/v1/ae/git-mode?")) {
    const pr = new URLSearchParams(url.split("?")[1]).get("pr")!;
    const head = yeses.get(pr);
    return json(200, { pr, mode: "ask", owner_yes: !!head, head: head ?? HEAD });
  }
  const yesPath = /^\/v1\/ae\/prs\/([^/]+)\/([^/]+)\/(\d+)\/yes$/.exec(url);
  if (yesPath && init?.method === "DELETE") {
    yeses.delete(`https://github.com/${yesPath[1]}/${yesPath[2]}/pull/${yesPath[3]}`);
    return json(200, { taken_back: true });
  }
  if (url !== URL) return json(404, {});
  if (init?.method === "PUT") {
    if (refuse) return json(refuse.status, refuse.body);
    const sent = JSON.parse(String(init.body)) as { mode: string };
    current = { ...current, mode: sent.mode };
    return json(200, current);
  }
  return json(200, current);
}

function renderSplit(permission = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AeComposerModeSplit
        sessionId={SESSION}
        permissionWords="Bypass permissions"
        renderPermission={(inSplit) =>
          permission ? (
            <button type="button" data-testid="perm" data-in-split={String(inSplit)}>
              {inSplit ? "Bypass" : "Bypass permissions"}
            </button>
          ) : null
        }
      />
    </QueryClientProvider>,
  );
}

async function openMenu() {
  const chip = await screen.findByTestId("composer-git-mode-chip");
  fireEvent.pointerDown(chip, { button: 0, ctrlKey: false, pointerType: "mouse" });
  return screen.findByTestId("composer-git-mode-menu");
}

function puts(): RequestInit[] {
  return mocks.fetch.mock.calls
    .map(([, init]) => init as RequestInit | undefined)
    .filter((init): init is RequestInit => init?.method === "PUT");
}

describe("AeComposerModeSplit", () => {
  beforeEach(() => {
    current = { mode: "ready", default: false, lead_id: null };
    refuse = null;
    tracked = [];
    yeses.clear();
    mocks.fetch.mockReset();
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(route(url, init)),
    );
  });
  afterEach(cleanup);

  it("puts the permission word and the Git icon in one pill", async () => {
    renderSplit();
    const chip = await screen.findByTestId("composer-git-mode-chip");
    expect(chip.getAttribute("data-git-mode")).toBe("ready");
    expect(chip.getAttribute("aria-label")).toBe("Git mode: Merge when ready");
    const split = screen.getByTestId("composer-mode-split");
    expect(split.contains(screen.getByTestId("perm"))).toBe(true);
    expect(screen.getByTestId("perm").getAttribute("data-in-split")).toBe("true");
  });

  it("lists the three modes in order with a hint under each and the footer", async () => {
    renderSplit();
    const menu = await openMenu();
    const rows = AE_GIT_MODES.map((mode) => screen.getByTestId(`composer-git-mode-option-${mode}`));
    expect(rows.map((row) => row.textContent)).toEqual([
      `Ask me to merge${AE_GIT_MODE_HINTS.ask}`,
      `Merge when ready${AE_GIT_MODE_HINTS.ready}`,
      `Through to main${AE_GIT_MODE_HINTS.main}`,
    ]);
    for (const mode of AE_GIT_MODES) {
      const hint = AE_GIT_MODE_HINTS[mode];
      expect(hint.length).toBeGreaterThan(0);
      expect(hint.length).toBeLessThanOrEqual(140);
    }
    expect(AE_GIT_MODE_HINTS.ready).toContain("change screens");
    expect(menu.textContent).toContain(AE_GIT_MODE_FOOTER);
    expect(screen.getByTestId("composer-git-mode-option-ready").getAttribute("data-state")).toBe(
      "checked",
    );
  });

  it("sets the mode with a PUT that carries no bearer token", async () => {
    renderSplit();
    await openMenu();
    fireEvent.click(screen.getByTestId("composer-git-mode-option-main"));
    await waitFor(() => expect(puts()).toHaveLength(1));
    const init = puts()[0];
    expect(JSON.parse(String(init.body))).toEqual({ mode: "main" });
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    await waitFor(() =>
      expect(screen.getByTestId("composer-git-mode-chip").getAttribute("data-git-mode")).toBe(
        "main",
      ),
    );
  });

  it("keeps the new mode when a read from before the write lands last", async () => {
    renderSplit();
    await screen.findByTestId("composer-git-mode-chip");
    let landOldRead: (res: Response) => void = () => {};
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) =>
      url === URL && init?.method === "GET"
        ? new Promise<Response>((resolve) => {
            landOldRead = resolve;
          })
        : Promise.resolve(route(url, init)),
    );
    await openMenu(); // opening reads the mode again
    fireEvent.click(screen.getByTestId("composer-git-mode-option-main"));
    const mode = () => screen.getByTestId("composer-git-mode-chip").getAttribute("data-git-mode");
    await waitFor(() => expect(mode()).toBe("main"));
    await act(async () => {
      landOldRead(json(200, { mode: "ready", default: false, lead_id: null }));
      await new Promise((resolve) => {
        setTimeout(resolve, 20); // its body is read, then kept
      });
    });
    expect(mode()).toBe("main");
  });

  it("shows the server's refusal sentence when the write fails", async () => {
    refuse = {
      status: 403,
      body: { error: { message: "Only the chat's owner can set its Git mode; nothing changed." } },
    };
    renderSplit();
    await openMenu();
    fireEvent.click(screen.getByTestId("composer-git-mode-option-ask"));
    const alert = await screen.findByTestId("composer-git-mode-error");
    expect(alert.textContent).toBe("Only the chat's owner can set its Git mode; nothing changed.");
    expect(screen.getByTestId("composer-git-mode-chip").getAttribute("data-git-mode")).toBe(
      "ready",
    );
  });

  it("shows a helper chat its lead's mode read only, with the note", async () => {
    current = { mode: "ask", default: false, lead_id: "lead123" };
    renderSplit();
    const chip = await screen.findByTestId("composer-git-mode-chip");
    expect(chip.getAttribute("aria-label")).toBe("Git mode: Ask me to merge (the lead's)");
    await openMenu();
    expect(screen.getByTestId("composer-git-mode-child-note").textContent).toBe(
      AE_GIT_MODE_CHILD_NOTE,
    );
    const main = screen.getByTestId("composer-git-mode-option-main");
    expect(main.getAttribute("data-disabled")).not.toBeNull();
    fireEvent.click(main);
    expect(puts()).toHaveLength(0);
  });

  it("lands a slow write on the chat it was sent for, not the chat now on screen", async () => {
    const OTHER = "o".repeat(32);
    let release: (res: Response) => void = () => {};
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === URL && init?.method === "PUT") {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      if (url === `/v1/ae/sessions/${OTHER}/git-mode`) {
        return Promise.resolve(json(200, { mode: "ask", default: false, lead_id: null }));
      }
      return Promise.resolve(route(url, init));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(aeGitModeQueryKey(OTHER), { mode: "ask", isDefault: false, leadId: null });
    const split = (sessionId: string) => (
      <QueryClientProvider client={client}>
        <AeComposerModeSplit
          sessionId={sessionId}
          permissionWords={null}
          renderPermission={() => null}
        />
      </QueryClientProvider>
    );
    const view = render(split(SESSION));
    await openMenu();
    fireEvent.click(screen.getByTestId("composer-git-mode-option-main"));
    await waitFor(() => expect(puts()).toHaveLength(1));
    view.rerender(split(OTHER));
    release(json(200, { mode: "main", default: false, lead_id: null }));
    await waitFor(() =>
      expect(client.getQueryData(aeGitModeQueryKey(SESSION))).toMatchObject({ mode: "main" }),
    );
    expect(client.getQueryData(aeGitModeQueryKey(OTHER))).toMatchObject({ mode: "ask" });
    expect(screen.getByTestId("composer-git-mode-chip").getAttribute("data-git-mode")).toBe("ask");
  });

  it("marks a helper's cached mode stale after its lead's mode changes", async () => {
    const HELPER = "h".repeat(32);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(aeGitModeQueryKey(HELPER), {
      mode: "ready",
      isDefault: false,
      leadId: SESSION,
    });
    render(
      <QueryClientProvider client={client}>
        <AeComposerModeSplit
          sessionId={SESSION}
          permissionWords={null}
          renderPermission={() => null}
        />
      </QueryClientProvider>,
    );
    await openMenu();
    expect(client.getQueryState(aeGitModeQueryKey(HELPER))?.isInvalidated).toBe(false);
    fireEvent.click(screen.getByTestId("composer-git-mode-option-ask"));
    await waitFor(() =>
      expect(client.getQueryState(aeGitModeQueryKey(HELPER))?.isInvalidated).toBe(true),
    );
    expect(client.getQueryState(aeGitModeQueryKey(SESSION))?.isInvalidated).toBe(false);
  });

  it("reads the mode again each time the menu opens", async () => {
    renderSplit();
    await screen.findByTestId("composer-git-mode-chip");
    const gets = () =>
      mocks.fetch.mock.calls.filter(
        ([url, init]) => url === URL && (init as RequestInit | undefined)?.method === "GET",
      ).length;
    const before = gets();
    await openMenu();
    await waitFor(() => expect(gets()).toBe(before + 1));
  });

  it("renders the permission chip alone when the server has no Git mode route", async () => {
    mocks.fetch.mockImplementation(() => Promise.resolve(json(404, {})));
    renderSplit();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("perm").getAttribute("data-in-split")).toBe("false"),
    );
    expect(screen.queryByTestId("composer-mode-split")).toBeNull();
  });

  it("shows the Git half alone when the harness has no permission mode", async () => {
    renderSplit(false);
    await screen.findByTestId("composer-git-mode-chip");
    expect(screen.queryByTestId("perm")).toBeNull();
  });
  it("lists a stored yes on the chat's pull requests and takes it back, step row or not", async () => {
    const pr = "https://github.com/acme/widgets/pull/378";
    tracked = [pr, "https://github.com/acme/widgets/pull/12"];
    yeses.set(pr, HEAD);
    renderSplit();
    await openMenu();
    const row = await screen.findByTestId("composer-git-mode-yes");
    expect(row).toHaveTextContent("Your yes: acme/widgets#378 at 4f2a9c1");
    expect(row).toHaveTextContent("Take it back");
    fireEvent.click(row);
    await waitFor(() =>
      expect(
        mocks.fetch.mock.calls.some(([, init]) => (init as RequestInit)?.method === "DELETE"),
      ).toBe(true),
    );
    const [url, init] = mocks.fetch.mock.calls.find(
      ([, i]) => (i as RequestInit)?.method === "DELETE",
    ) as [string, RequestInit];
    expect(url).toBe("/v1/ae/prs/acme/widgets/378/yes");
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    await waitFor(() => expect(screen.queryByTestId("composer-git-mode-yes")).toBeNull());
  });

  it("asks about at most ten pull requests, and only once the menu opens", async () => {
    tracked = Array.from({ length: 14 }, (_, i) => `https://github.com/acme/widgets/pull/${i + 1}`);
    renderSplit();
    await screen.findByTestId("composer-git-mode-chip");
    const reads = () =>
      mocks.fetch.mock.calls.filter(([u]) => String(u).startsWith("/v1/ae/git-mode?")).length;
    expect(reads()).toBe(0);
    await openMenu();
    await waitFor(() => expect(reads()).toBe(10));
    expect(screen.queryByTestId("composer-git-mode-yes")).toBeNull();
  });
});
