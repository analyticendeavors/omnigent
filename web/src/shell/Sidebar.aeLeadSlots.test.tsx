// A family lead's fixed right-hand slots, rendered (omnigent-ae, 2026-10-26): the
// chevron never moves, the actions wrapper takes no clicks and is desktop-only,
// a wide marker or the shared icon never lands on the spinner, the spinner takes
// the time's place when nothing else is there (no room held for it when idle), and
// the fade follows hover, focus inside the actions and an open menu.

import type * as ActivityHooksModule from "@/hooks/aeSessionActivityHooks";
import type * as IdentityModule from "@/lib/identity";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useScopeCache", () => import("@/test/mockScopeCache"));

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  archived: vi.fn(),
  archiveOne: vi.fn(),
  archiveMany: vi.fn(),
  states: new Map<string, unknown>(),
}));

vi.mock("@/hooks/useIsMobileViewport", () => ({ useIsMobileViewport: () => false }));
vi.mock("@/lib/serverOrigin", () => ({ isCurrentServerLocal: () => false }));
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  authenticatedFetch: mocks.fetch,
  getCurrentUserId: () => "viewer@example.com",
  resolveIdentity: () => Promise.resolve("viewer@example.com"),
}));
vi.mock("@/hooks/useConversations", async () => {
  const { conversationHooksMock } = await import("@/test/sidebarMockHelpers");
  return {
    ...conversationHooksMock(),
    fetchConversationsPage: mocks.archived,
    usePinnedConversations: () => ({
      data: { conversations: [], filterHonored: true },
      isSuccess: true,
    }),
    useProjects: () => ({ data: [] }),
    useMoveToProject: () => ({ mutate: vi.fn() }),
    useTogglePinnedConversation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
    useArchiveConversation: () => ({ mutate: mocks.archiveOne }),
    useBulkArchiveConversations: () => ({
      mutate: mocks.archiveMany,
      mutateAsync: mocks.archiveMany,
      isPending: false,
      isError: false,
    }),
  };
});
vi.mock("@/hooks/aeSessionActivityHooks", async (importOriginal) => ({
  ...(await importOriginal<typeof ActivityHooksModule>()),
  useAeSessionRowState: (c: { id: string }) => ({
    state: mocks.states.get(c.id) ?? null,
    scheduled: null,
  }),
}));
vi.mock("@/components/PermissionsModal", () => ({ PermissionsModal: () => null }));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Conversation, useConversations } from "@/hooks/useConversations";
import { SidebarDataProvider } from "@/hooks/useSidebarData";
import { CapabilitiesProvider } from "@/lib/CapabilitiesContext";
import { resetAeFamilyClosedCache } from "@/lib/aeFamilyClosed";
import { resetAeFamilyFoldsCache } from "@/lib/aeFamilyTree";
import { FALLBACK_SERVER_INFO } from "@/lib/capabilities";
import { conversation, conversationPage } from "@/test/sidebarMockHelpers";
import { Sidebar } from "./Sidebar";

const useConvMock = vi.mocked(useConversations);

function sid(name: string): string {
  return Buffer.from(name).toString("hex").padStart(32, "0");
}

function row(name: string, updated: number, labels: Record<string, string> = {}): Conversation {
  return conversation(sid(name), { title: name, updated_at: updated, created_at: updated, labels });
}

// Newest first, as the list pages them.
const ROWS = [
  row("Lead", 50, {}),
  row("Child A", 40, { "ae.orch": sid("Lead") }),
  row("Child B", 30, { "ae.orch": sid("Lead") }),
];

function setView(view: Record<string, unknown>) {
  localStorage.setItem(
    "omnigent:sidebar-view",
    JSON.stringify({ grouping: "family", ordering: "updated", show: [], ...view }),
  );
}

function renderSidebar({ strict = false }: { strict?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrap = strict ? StrictMode : "div";
  return render(
    <Wrap>
      <QueryClientProvider client={qc}>
        <SidebarDataProvider>
          <TooltipProvider>
            <MemoryRouter initialEntries={["/"]}>
              <CapabilitiesProvider
                info={{
                  ...FALLBACK_SERVER_INFO,
                  features: { ...FALLBACK_SERVER_INFO.features, sidebar_grouping_ui: true },
                }}
              >
                <Sidebar open={true} onClose={vi.fn()} />
              </CapabilitiesProvider>
            </MemoryRouter>
          </TooltipProvider>
        </SidebarDataProvider>
      </QueryClientProvider>
    </Wrap>,
  );
}

function lead(): HTMLElement {
  return document.querySelector<HTMLElement>(`li[data-sidebar-session-id="${sid("Lead")}"]`)!;
}
const link = () => lead().querySelector<HTMLElement>(`a[href="/c/${sid("Lead")}"]`)!;
const chevron = () => within(lead()).getByTestId("ae-family-fold");

function useRows(rows: Conversation[]) {
  useConvMock.mockImplementation(() => conversationPage(rows));
}

beforeEach(() => {
  localStorage.clear();
  resetAeFamilyFoldsCache();
  resetAeFamilyClosedCache();
  mocks.archived.mockReset();
  mocks.archived.mockResolvedValue({ data: [] });
  mocks.fetch.mockReset();
  mocks.fetch.mockResolvedValue(new Response("{}", { status: 404 }));
  mocks.states.clear();
  useRows(ROWS);
  setView({});
});

afterEach(() => {
  cleanup();
  useConvMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("lead row slots", () => {
  it("renders the actions wrapper with no pointer events, desktop only, buttons clickable", () => {
    renderSidebar();
    const wrapper = within(lead()).getByTestId("conversation-actions").parentElement!;
    expect(wrapper.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["pointer-events-none", "hidden", "md:flex"]),
    );
    for (const id of [
      "quick-pin-conversation",
      "quick-archive-conversation",
      "conversation-actions",
    ]) {
      const btn = within(wrapper).getByTestId(id);
      expect(btn.className.split(/\s+/)).toContain("pointer-events-auto");
      expect(btn.className.split(/\s+/)).toContain("hidden");
    }
  });

  it("keeps the chevron's classes and position the same idle, thinking and folded", () => {
    renderSidebar();
    const idle = chevron().className;
    expect(idle.split(/\s+/)).toContain("right-1");
    expect(chevron().getAttribute("style")).toBeNull();
    cleanup();
    useRows(
      [row("Lead", 50, {}), ...ROWS.slice(1)].map((c) =>
        c.id === sid("Lead") ? { ...c, status: "running" as const } : c,
      ),
    );
    mocks.states.set(sid("Lead"), { kind: "running" });
    renderSidebar();
    expect(chevron().className).toBe(idle);
    fireEvent.click(chevron());
    expect(
      chevron().className.replace(
        "bg-foreground/10 text-foreground",
        "bg-foreground/[0.06] text-muted-foreground",
      ),
    ).toBe(idle);
  });

  it("keeps no room for a spinner on an idle lead, so the title runs to what the slot holds", () => {
    renderSidebar();
    expect(within(lead()).queryByTestId("ae-lead-spinner")).toBeNull();
    // No time shown here, so the slot is empty: 28 + the 8px title gap.
    expect(link().style.paddingRight).toBe("36px");
  });

  it("puts a thinking lead's spinner in the time slot, in place of the time", () => {
    mocks.states.set(sid("Lead"), { kind: "running" });
    renderSidebar();
    const spinner = within(lead()).getByTestId("ae-lead-spinner");
    expect(spinner.style.right).toBe("28px");
    expect(spinner.getAttribute("data-in-time")).toBe("true");
    expect(within(lead()).queryByTestId("ae-lead-time")).toBeNull();
    expect(within(lead()).queryByTestId("session-row-updated")).toBeNull();
    // The slot is as wide as the 14px spinner: 28 + 14 + the 8px title gap.
    expect(link().style.paddingRight).toBe("50px");
  });

  it("shows the folded-running spinner in the time slot", () => {
    useRows(ROWS.map((c) => (c.id === sid("Child A") ? { ...c, status: "running" as const } : c)));
    renderSidebar();
    fireEvent.click(chevron());
    expect(within(lead()).getByTestId("ae-lead-spinner").style.right).toBe("28px");
    expect(within(lead()).queryByTestId("ae-family-fold-running")).toBeNull();
  });

  it("reserves the 20px bubble for a shared lead and puts the icon clear of it", () => {
    useRows(ROWS.map((c) => (c.id === sid("Lead") ? { ...c, owner: "other@example.com" } : c)));
    mocks.states.set(sid("Lead"), { kind: "awaiting", count: 1 });
    renderSidebar();
    // Bubble 28..48, icon 52..76, then the 8px title gap.
    expect(link().style.paddingRight).toBe("84px");
    expect(within(lead()).getByRole("img", { name: "Shared session" }).style.right).toBe("52px");
  });

  it("sizes an idle lead's slot to its unseen dot, not the 34px column", () => {
    mocks.states.set(sid("Lead"), { kind: "unseen" });
    renderSidebar();
    expect(link().style.paddingRight).toBe(`${28 + 7 + 8}px`);
  });

  it("keeps the bubble in view left of the actions on hover, and widens only that row's reserve", () => {
    mocks.states.set(sid("Lead"), { kind: "awaiting", count: 1 });
    renderSidebar();
    const slot = within(lead()).getByTestId("ae-lead-time");
    expect(slot.className).toContain("md:group-hover:right-[110px]!");
    expect(slot.className).not.toContain("md:group-hover:opacity-0");
    expect(link().className).toContain("md:group-hover:pr-[138px]!");
    expect(link().className).not.toContain("md:group-hover:pr-[106px]!");
    expect(
      within(slot).getByRole("img", { name: "Paused until you answer. 1 approval prompt" }),
    ).toBeInTheDocument();
    expect(within(slot).getByTestId("ae-awaiting-marker")).toBeInTheDocument();
  });

  it("puts the folded-running spinner left of the bubble in the time slot", () => {
    mocks.states.set(sid("Lead"), { kind: "awaiting", count: 1 });
    useRows(ROWS.map((c) => (c.id === sid("Child A") ? { ...c, status: "running" as const } : c)));
    renderSidebar();
    fireEvent.click(chevron());
    const marker = within(lead()).getByTestId("ae-lead-time");
    expect(marker.style.right).toBe("28px");
    // Only the lead's own pop-up waits, so no family count sits beside the bubble (review
    // round 1 on PR 822): the spinner is right beside it.
    expect(within(lead()).getByTestId("ae-lead-spinner").style.right).toBe("52px");
    expect(link().style.paddingRight).toBe("76px");
  });

  // Family roll-up (needs-levels vote 2A, 2026-12-10): a folded lead shows the strongest
  // level in its family with how many questions wait; an open one shows only its own.
  const withChild = (name: string, extra: Partial<Conversation>) =>
    useConvMock.mockImplementation(() =>
      conversationPage(ROWS.map((c) => (c.id === sid(name) ? { ...c, ...extra } : c))),
    );

  it("rolls a folded child's pop-up up to the lead as paused, with a count", () => {
    withChild("Child A", { pending_elicitations_count: 1 });
    renderSidebar();
    expect(within(lead()).queryByTestId("ae-awaiting-marker")).toBeNull();
    fireEvent.click(chevron());
    const slot = within(lead()).getByTestId("ae-lead-time");
    expect(within(slot).getByTestId("ae-awaiting-marker")).toHaveAttribute("data-level", "paused");
    expect(within(slot).getByTestId("ae-awaiting-count")).toHaveTextContent("1");
    // The count takes 16px of the title's room, left of the 20px bubble.
    expect(link().style.paddingRight).toBe(`${28 + 20 + 16 + 8}px`);
    expect(link().className).toContain("md:group-hover:pr-[154px]!");
  });

  it("lets the strongest level win and counts every question in the family", () => {
    mocks.states.set(sid("Lead"), { kind: "awaiting", count: 0, cards: 2 });
    withChild("Child B", { pending_elicitations_count: 1 });
    renderSidebar();
    // Open: the lead shows its own level, with no count.
    let slot = within(lead()).getByTestId("ae-lead-time");
    expect(within(slot).getByTestId("ae-awaiting-marker")).toHaveAttribute("data-level", "waiting");
    expect(within(slot).queryByTestId("ae-awaiting-count")).toBeNull();
    fireEvent.click(chevron());
    slot = within(lead()).getByTestId("ae-lead-time");
    expect(within(slot).getByTestId("ae-awaiting-marker")).toHaveAttribute("data-level", "paused");
    expect(within(slot).getByTestId("ae-awaiting-count")).toHaveTextContent("3");
  });

  it("keeps the chevron's count grey: the marker carries the wait", () => {
    withChild("Child A", { pending_elicitations_count: 1 });
    renderSidebar();
    fireEvent.click(chevron());
    expect(within(lead()).getByTestId("ae-family-fold-count").className).not.toContain(
      "bg-brand-accent",
    );
  });

  it("puts a running lead's spinner left of its waiting marker", () => {
    mocks.states.set(sid("Lead"), { kind: "awaiting", count: 0, cards: 1, running: true });
    renderSidebar();
    expect(within(lead()).getByTestId("ae-lead-time").style.right).toBe("28px");
    expect(within(lead()).getByTestId("ae-lead-spinner").style.right).toBe("52px");
    // 14px, the mockup's spinner beside a marker.
    expect(within(lead()).getByTestId("ae-lead-spinner").firstElementChild).toHaveClass("size-3.5");
  });

  it("lets focus on the chevron leave the time and spinner alone, but not focus in the actions", () => {
    mocks.states.set(sid("Lead"), { kind: "unseen" });
    renderSidebar();
    const hide = within(lead()).getByTestId("ae-lead-time").className;
    expect(hide).toContain(
      "group-has-[:focus-visible:not([data-testid=ae-family-fold])]:opacity-0",
    );
    expect(hide).not.toContain("group-has-[:focus-visible]:");
    const actions = within(lead()).getByTestId("conversation-actions");
    expect(actions.className).toContain(
      "group-has-[:focus-visible:not([data-testid=ae-family-fold])]:opacity-100",
    );
  });

  it("truncates the title at the actions on hover and focus, with no fade over it", () => {
    renderSidebar();
    expect(link().className).toContain("md:group-hover:pr-[106px]!");
    expect(link().className).toContain(
      "md:group-has-[:focus-visible:not([data-testid=ae-family-fold])]:pr-[106px]!",
    );
    expect(link().className).not.toContain("md:group-hover:pr-20");
    const cls = within(lead()).getByTestId("conversation-actions").parentElement!.className;
    expect(cls).not.toContain("--ae-fade-color");
    expect(cls).not.toContain("bg-[");
  });
});

describe("measured time text", () => {
  it("keeps following the time's width under StrictMode, on lead and standalone rows", () => {
    // Review round 1 (2026-12-10): StrictMode's mount, unmount and remount left the
    // ResizeObserver disconnected, so "5m" changing to "12h" kept the 15px reserve.
    let timeW = 15;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const w = this.parentElement?.dataset.testid === "session-row-updated" ? timeW : 0;
      return { width: w, height: 0, top: 0, left: 0, right: w, bottom: 0, x: 0, y: 0 } as DOMRect;
    });
    const live = new Set<{ cb: () => void }>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private entry: { cb: () => void };
        constructor(cb: () => void) {
          this.entry = { cb };
        }
        observe() {
          live.add(this.entry);
        }
        unobserve() {}
        disconnect() {
          live.delete(this.entry);
        }
      },
    );
    useRows([...ROWS, row("Solo", 20, {})]);
    setView({ show: ["updated"] });
    renderSidebar({ strict: true });
    const solo = () => document.querySelector<HTMLElement>(`a[href="/c/${sid("Solo")}"]`)!;
    // The lead's slot: 28 + the text + the 8px title gap.
    expect(link().style.paddingRight).toBe("51px");
    expect(solo().style.getPropertyValue("--ae-time-w")).toBe("15px");

    timeW = 24;
    act(() => {
      for (const o of live) o.cb();
    });
    expect(link().style.paddingRight).toBe("60px");
    expect(solo().style.getPropertyValue("--ae-time-w")).toBe("24px");
  });
});

// Titles ran short beside a "6 PM" clock and a running disc (owner call, 2026-12-10): the
// badge reserved 68px whatever it said, and the spinner sat left of that empty room. The
// badge's rendered width now sets the reserve, so the spinner sits right beside it.
describe("wide badges keep only their own width", () => {
  function measureBadge(w: number) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const width = this.dataset.testid === "ae-wide-badge" ? w : 0;
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 } as DOMRect;
    });
  }
  const clock = { kind: "scheduled" as const, at: Date.now() + 3 * 3_600_000, waker: "check-in" };

  it("puts a folded family's spinner right beside the lead's clock", () => {
    measureBadge(40);
    mocks.states.set(sid("Lead"), clock);
    useRows(ROWS.map((c) => (c.id === sid("Child A") ? { ...c, status: "running" as const } : c)));
    renderSidebar();
    fireEvent.click(chevron());
    expect(within(lead()).getByTestId("ae-lead-time").style.right).toBe("28px");
    expect(within(lead()).getByTestId("ae-lead-spinner").style.right).toBe(`${28 + 40 + 4}px`);
    expect(link().style.paddingRight).toBe(`${28 + 40 + 4 + 16 + 8}px`);
  });

  it("sizes a standalone row's reserve to its idle disc", () => {
    measureBadge(30);
    useRows([...ROWS, row("Solo", 20, {})]);
    mocks.states.set(sid("Solo"), { kind: "quiet", quietForMs: 15 * 60_000 });
    renderSidebar();
    const solo = document.querySelector<HTMLElement>(`a[href="/c/${sid("Solo")}"]`)!;
    expect(solo.style.getPropertyValue("--ae-time-w")).toBe("30px");
    expect(solo.className).toContain("pr-[calc(var(--ae-time-w,44px)+12px)]");
  });
});
