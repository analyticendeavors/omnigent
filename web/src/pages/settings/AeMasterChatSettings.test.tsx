import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ showToast: vi.fn() }));

import { showToast } from "@/components/ui/toast";
import { aeRolesDoc } from "@/lib/aeRoles";
import { AE_HINT_MAX, AE_SETTING_HINTS } from "@/lib/aeSettingHints";
import { authenticatedFetch } from "@/lib/identity";
import { AeMasterChatSettings } from "./AeMasterChatSettings";

const STATE = {
  revision: 3,
  default_preset: "balanced",
  apply_start_on: true,
  presets: [
    {
      id: "balanced",
      title: "Balanced",
      icon: "scale",
      color: "teal",
      description: "",
      roles: {
        lead: { mode: "session" },
        planner: { mode: "auto" },
        reviewer: { mode: "auto" },
        builder: { mode: "auto" },
        helper: { mode: "auto" },
      },
      rules: { raise_or_lower: "tell", lead_steps_down: true, auto_raises: 1 },
    },
  ],
  starters: [],
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AeMasterChatSettings />
    </QueryClientProvider>,
  );
}

const puts = () =>
  vi
    .mocked(authenticatedFetch)
    .mock.calls.filter(([, init]) => init?.method === "PUT")
    .map(([, init]) => JSON.parse(String(init!.body)));

async function ready() {
  const select = await screen.findByTestId("ae-master-brief-select");
  await waitFor(() => expect(select).not.toBeDisabled());
  return select;
}

function openSelect(select: HTMLElement) {
  fireEvent.keyDown(select, { key: "Enter" });
}

beforeEach(() => {
  vi.mocked(authenticatedFetch).mockReset();
  vi.mocked(showToast).mockReset();
  window.location.hash = "";
});
afterEach(cleanup);

describe("AeMasterChatSettings", () => {
  it("renders nothing outside a query client", () => {
    render(<AeMasterChatSettings />);
    expect(screen.queryByTestId("settings-group-master-chat")).toBeNull();
  });

  it("shows both controls with their labels and a non-empty hint each", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    await ready();
    const group = screen.getByTestId("settings-group-master-chat");
    expect(within(group).getByText("Master chat")).toBeTruthy();
    for (const [testId, id] of [
      ["ae-master-brief", "master.brief"],
      ["ae-master-alerts", "master.alerts"],
      ["ae-master-cards", "master.cards_per_call"],
    ] as const) {
      const { label, hint } = AE_SETTING_HINTS[id];
      expect(hint.trim()).not.toBe("");
      expect(hint.length).toBeLessThanOrEqual(AE_HINT_MAX);
      expect(screen.getByTestId(testId).textContent).toContain(label);
      const about = screen.getByRole("button", { name: `About ${label}` });
      expect(about.tabIndex).toBeGreaterThanOrEqual(0);
    }
  });

  it("reads absent values as 08:00 and on", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    const select = await ready();
    expect(select.textContent).toBe("08:00");
    expect(screen.getByTestId("ae-master-alerts-toggle")).toBeChecked();
  });

  it("reads the stored time and off", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_brief_at: "07:30", master_alerts: false }),
    );
    mount();
    const select = await ready();
    expect(select.textContent).toBe("07:30");
    expect(screen.getByTestId("ae-master-alerts-toggle")).not.toBeChecked();
    cleanup();
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_brief_at: "off" }),
    );
    mount();
    expect((await ready()).textContent).toBe("Off");
  });

  it("lists Off, then every quarter hour from 05:00 to 21:45 and nothing else", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    openSelect(await ready());
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent ?? "");
    const expected = Array.from({ length: 17 * 4 }, (_, i) => {
      const hh = String(5 + Math.floor(i / 4)).padStart(2, "0");
      return `${hh}:${["00", "15", "30", "45"][i % 4]}`;
    });
    expect(options).toEqual(["Off", ...expected]);
  });

  it("shows a stored time that is off the list as one extra checked option after Off", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_brief_at: "04:00" }),
    );
    mount();
    const select = await ready();
    expect(select.textContent).toBe("04:00");
    openSelect(select);
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent).slice(0, 3)).toEqual(["Off", "04:00", "05:00"]);
    expect(options.at(-1)!.textContent).toBe("21:45");
    expect(options).toHaveLength(70);
    expect(options.filter((o) => o.getAttribute("aria-selected") === "true")).toHaveLength(1);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("sends the stored off-list time unchanged when the switch is flipped", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_brief_at: "04:00" }),
    );
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ master_brief_at: "04:00", master_alerts: false });
  });

  it("saves a picked time as master_brief_at", async () => {
    vi.mocked(authenticatedFetch).mockImplementation((_p, init) =>
      json(init?.method === "PUT" ? { ...STATE, revision: 4, master_brief_at: "06:15" } : STATE),
    );
    mount();
    openSelect(await ready());
    fireEvent.click(await screen.findByRole("option", { name: "06:15" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ revision: 3, master_brief_at: "06:15" });
  });

  it("saves Off as the string off", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    openSelect(await ready());
    fireEvent.click(await screen.findByRole("option", { name: "Off" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ master_brief_at: "off" });
  });

  it("saves the switch as master_alerts true or false", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ master_alerts: false });
    cleanup();
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_alerts: false }),
    );
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ master_alerts: true });
  });

  it("saves one card at a time as master_cards_per_call 1, and off as null", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    await ready();
    const toggle = screen.getByTestId("ae-master-cards-toggle");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ master_cards_per_call: 1 });
    cleanup();
    vi.mocked(authenticatedFetch).mockImplementation(() =>
      json({ ...STATE, master_cards_per_call: 1 }),
    );
    mount();
    await ready();
    expect(screen.getByTestId("ae-master-cards-toggle")).toBeChecked();
    fireEvent.click(screen.getByTestId("ae-master-cards-toggle"));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ master_cards_per_call: null });
  });

  it("disables both controls while a save is in flight", async () => {
    let release: (value: Response) => void = () => {};
    vi.mocked(authenticatedFetch).mockImplementation((_p, init) =>
      init?.method === "PUT"
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : json(STATE),
    );
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(screen.getByTestId("ae-master-brief-select")).toBeDisabled());
    expect(screen.getByTestId("ae-master-alerts-toggle")).toBeDisabled();
    release(new Response(JSON.stringify({ ...STATE, revision: 4, master_alerts: false })));
    await waitFor(() => expect(screen.getByTestId("ae-master-brief-select")).not.toBeDisabled());
  });

  it("shows the conflict toast when the server's revision moved", async () => {
    vi.mocked(authenticatedFetch).mockImplementation((_p, init) =>
      init?.method === "PUT" ? json({ error: { ...STATE, revision: 9 } }, 409) : json(STATE),
    );
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(vi.mocked(showToast).mock.calls[0]![0]).toContain("changed on another device");
  });

  it("shows the error toast when the save fails", async () => {
    vi.mocked(authenticatedFetch).mockImplementation((_p, init) =>
      init?.method === "PUT" ? json({ detail: "nope" }, 500) : json(STATE),
    );
    mount();
    await ready();
    fireEvent.click(screen.getByTestId("ae-master-alerts-toggle"));
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(vi.mocked(showToast).mock.calls[0]![0]).toContain("Could not save");
  });

  it("focuses the time select and scrolls to the card when the hash is #master-chat", async () => {
    window.location.hash = "#master-chat";
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    const select = await ready();
    await waitFor(() => expect(document.activeElement).toBe(select));
    expect(scroll).toHaveBeenCalled();
    scroll.mockRestore();
  });

  it("leaves focus alone without the hash", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(() => json(STATE));
    mount();
    const select = await ready();
    expect(document.activeElement).not.toBe(select);
  });
});

describe("aeRolesDoc carries the master chat fields", () => {
  it("keeps both through a save of an unrelated field", () => {
    const doc = aeRolesDoc({
      ...STATE,
      master_brief_at: "07:30",
      master_alerts: false,
      child_prompts: false,
    } as never);
    expect(doc).toMatchObject({ master_brief_at: "07:30", master_alerts: false });
    expect(aeRolesDoc(STATE as never)).not.toHaveProperty("master_brief_at");
  });
});
