import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AeClaudeConnector, AeClaudeConnectors } from "@/hooks/useAeClaudeConnectors";
import type { Host } from "@/hooks/useHosts";
import { CLAUDE_AI_CONNECTORS_URL } from "@/lib/aeClaudeConnectors";
import { authenticatedFetch } from "@/lib/identity";
import { AeClaudeConnectorsCard } from "./AeClaudeConnectorsCard";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

const HOST = {
  host_id: "one",
  name: "Laptop",
  status: "online",
  configured_harnesses: { "claude-native": true },
} as unknown as Host;

const row = (
  name: string,
  status: AeClaudeConnector["status"] = "connected",
  source: AeClaudeConnector["source"] = "this_machine",
): AeClaudeConnector => ({ name, status, source });

function answer(over: Partial<AeClaudeConnectors> = {}): AeClaudeConnectors {
  return {
    account: { label: "Example account", kind: "cli_login" },
    state: "ok",
    checked_at: new Date(Date.now() - 2 * 60_000 - 1_000).toISOString(),
    account_connectors_readable: true,
    connectors: [],
    truncated: false,
    ...over,
  };
}

const reply = (over: Partial<AeClaudeConnectors> = {}) =>
  vi.mocked(authenticatedFetch).mockImplementation(async () => Response.json(answer(over)));
const fail = (status: number) =>
  vi.mocked(authenticatedFetch).mockImplementation(async () => new Response(null, { status }));

function mount(host: Host = HOST, client = new QueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <AeClaudeConnectorsCard host={host} />
    </QueryClientProvider>,
  );
}

const names = () => screen.getAllByRole("rowheader").map((cell) => cell.textContent);
const refreshButton = () => screen.queryByRole("button", { name: "Refresh connector list" });

describe("connectors card", () => {
  // A block body: a returned mock would be run as the test's teardown.
  beforeEach(() => {
    vi.mocked(authenticatedFetch).mockReset();
  });
  afterEach(cleanup);

  it.each([
    [{ status: "offline" }, "Reconnect Laptop to check connectors."],
    [
      { configured_harnesses: { "claude-native": "binary-missing" } },
      "Install Claude Code on Laptop first.",
    ],
    [{ configured_harnesses: { "claude-native": false } }, "Install Claude Code on Laptop first."],
  ])("sends no request for %o", (over, text) => {
    mount({ ...HOST, ...over } as unknown as Host);
    expect(screen.getByRole("status").textContent).toBe(text);
    expect(refreshButton()).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("says it is checking until the first answer arrives", () => {
    vi.mocked(authenticatedFetch).mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.getByRole("status").textContent).toBe("Checking connectors…");
  });

  it.each([
    [501, "Update OmniGent on Laptop to list connectors.", false],
    [502, "Claude did not answer in time.", true],
    [504, "Claude did not answer in time.", true],
    [500, "Could not check connectors.", true],
  ])("explains a %i answer", async (status, text, canRefresh) => {
    fail(status);
    mount();
    await screen.findByText(text);
    expect(!!refreshButton()).toBe(canRefresh);
  });

  it.each([403, 404])("hides the card on a %i", async (status) => {
    fail(status);
    const client = new QueryClient();
    const { container } = mount(HOST, client);
    // The card is on screen while loading, so wait for the read to settle first.
    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe("error"));
    expect(container.textContent).toBe("");
  });

  it.each([
    ["not_signed_in", "Claude is not signed in on Laptop."],
    [
      "account_unavailable",
      "The Claude account chosen for Laptop could not be used. Check it in the Claude Code card above.",
    ],
  ] as const)("explains %s", async (state, text) => {
    reply({ state });
    mount();
    await screen.findByText(text);
    expect(refreshButton()).not.toBeNull();
    expect(screen.queryByText(/ connected/)).toBeNull();
  });

  it("keeps the rows it has when account connectors could not be read", async () => {
    reply({ account_connectors_readable: false, connectors: [row("example-server")] });
    mount();
    await screen.findByText("Claude account connectors could not be read for this account.");
    expect(names()).toEqual(["example-server"]);
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("says when the list was cut short", async () => {
    reply({ truncated: true, connectors: [row("example-server")] });
    mount();
    await screen.findByText("Showing the first 200.");
    expect(names()).toEqual(["example-server"]);
  });

  it("offers Sign in only for a Claude account connector that needs it", async () => {
    reply({
      connectors: [
        row("claude.ai example", "needs_sign_in", "claude_account"),
        row("claude.ai failed", "failed", "claude_account"),
        row("claude.ai fine", "connected", "claude_account"),
        row("example-server", "needs_sign_in", "this_machine"),
      ],
    });
    mount();
    const link = await screen.findByRole("link", {
      name: "Sign in to claude.ai example, opens in your browser",
    });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(link.getAttribute("href")).toBe(CLAUDE_AI_CONNECTORS_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("2 need sign-in")).toBeTruthy();
    expect(screen.getByText("1 connected, checked 2 min ago")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Connector",
      "Comes from",
      "Status",
      "Action",
    ]);
  });

  it.each([
    [1, "1 needs sign-in"],
    [3, "3 need sign-in"],
  ])("agrees in number for %i", async (count, text) => {
    reply({
      connectors: Array.from({ length: count }, (_, i) => row(`example-${i}`, "needs_sign_in")),
    });
    mount();
    await screen.findByText(text);
  });

  it("orders by what needs attention, shows five, and unfolds the rest", async () => {
    reply({
      connectors: [
        ...["g", "Delta", "b", "f", "e", "c"].map((name) => row(name)),
        row("zulu", "failed"),
        row("yankee", "needs_sign_in"),
      ],
    });
    mount();
    const more = await screen.findByRole("button", { name: "Show 3 more" });
    expect(names()).toEqual(["yankee", "zulu", "b", "c", "Delta"]);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(names()).toEqual(["yankee", "zulu", "b", "c", "Delta", "e", "f", "g"]);
    expect(screen.getByRole("button", { name: "Show fewer" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
  });

  it("shows every row that needs attention, even past five", async () => {
    reply({
      connectors: [
        ...Array.from({ length: 6 }, (_, i) => row(`broken-${i}`, "failed")),
        row("example-server"),
      ],
    });
    mount();
    await screen.findByRole("button", { name: "Show 1 more" });
    expect(names()).toHaveLength(6);
  });

  it("folds to one line when everything is connected", async () => {
    reply({ connectors: ["a", "b", "c", "d", "e", "f"].map((name) => row(name)) });
    mount();
    const showAll = await screen.findByRole("button", { name: "Show all" });
    expect(screen.getByText("6 connected, checked 2 min ago")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/Services Claude chats/)).toBeNull();
    expect(refreshButton()).not.toBeNull();
    fireEvent.click(showAll);
    expect(names()).toHaveLength(6);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(less);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("marks the refresh button busy and spins it while a read runs", async () => {
    vi.mocked(authenticatedFetch).mockReturnValue(new Promise(() => {}));
    mount();
    expect(refreshButton()!.getAttribute("aria-disabled")).toBe("true");
    expect(refreshButton()!.querySelector("svg")!.classList).toContain("animate-spin");
    cleanup();
    reply({ connectors: [row("example-server", "failed")] });
    mount();
    await screen.findByRole("table");
    expect(refreshButton()!.getAttribute("aria-disabled")).toBe("false");
    expect(refreshButton()!.querySelector("svg")!.classList).not.toContain("animate-spin");
  });

  it.each([502, 504])("says it is checking while retrying after a %i", async (status) => {
    fail(status);
    mount();
    await screen.findByText("Claude did not answer in time.");
    vi.mocked(authenticatedFetch).mockReturnValue(new Promise(() => {}));
    fireEvent.click(refreshButton()!);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Checking connectors…"),
    );
  });

  it("folds again when a refresh finds everything connected", async () => {
    const six = ["a", "b", "c", "d", "e", "f"].map((name) => row(name));
    reply({ connectors: [...six, row("g", "failed")] });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Show 2 more" }));
    expect(names()).toHaveLength(7);
    reply({ connectors: six });
    fireEvent.click(refreshButton()!);
    const showAll = await screen.findByRole("button", { name: "Show all" });
    expect(screen.queryByRole("table")).toBeNull();
    // "Show N more" is collapsed too when attention comes back.
    reply({ connectors: [...six, row("g", "failed")] });
    await new Promise((done) => {
      setTimeout(done, 5);
    });
    fireEvent.click(refreshButton()!);
    await screen.findByRole("button", { name: "Show 2 more" });
    expect(showAll.isConnected).toBe(false);
  });

  it("signs a server on this machine in from steps in a full-width row", async () => {
    const list = answer({
      connectors: [
        row("claude.ai example", "needs_sign_in", "claude_account"),
        row("example-docs", "needs_sign_in"),
      ],
    });
    const posts: unknown[] = [];
    // The read after the sign-in waits, to show the gap it bridges.
    let release = () => {};
    vi.mocked(authenticatedFetch).mockImplementation(async (url, init) => {
      if (init?.method !== "POST" && posts.length === 2)
        return new Promise((resolve) => {
          release = () => resolve(Response.json(list));
        });
      if (init?.method !== "POST") return Response.json(list);
      posts.push([url, JSON.parse(String(init.body))]);
      return Response.json(
        posts.length === 1
          ? {
              status: "started",
              run_id: "r".repeat(24),
              link: "https://auth.example.com/authorize",
              expires_in: 600,
            }
          : { status: "connected" },
      );
    });
    mount();
    await screen.findByRole("table");
    expect(screen.getByText("2 need sign-in")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Sign in to example-docs on this machine" });
    expect(button.title).toBe("Signs in on this machine");
    // The claude.ai row keeps its link.
    expect(screen.getByRole("link", { name: /claude\.ai example/ })).toBeTruthy();
    fireEvent.click(button);
    expect(screen.getByText("signing in")).toBeTruthy();
    const panel = await screen.findByRole("group", { name: "Sign in to example-docs" });
    expect(panel.closest("td")?.getAttribute("colspan")).toBe("4");
    fireEvent.change(within(panel).getByRole("textbox"), {
      target: { value: "http://localhost:5/callback?code=c&state=s" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Finish" }));
    await screen.findByText("Signed in. Start a new chat to use it.");
    expect(screen.getByText("1 needs sign-in")).toBeTruthy();
    expect(posts).toEqual([
      ["/v1/hosts/one/claude-connectors/sign-in", { name: "example-docs" }],
      [
        "/v1/hosts/one/claude-connectors/sign-in/finish",
        { run_id: "r".repeat(24), address: "http://localhost:5/callback?code=c&state=s" },
      ],
    ]);
    await waitFor(() =>
      expect(vi.mocked(authenticatedFetch).mock.calls.map(([url]) => url)).toContain(
        "/v1/hosts/one/claude-connectors?refresh=true",
      ),
    );
    // That read still says it needs sign-in: its status shows, and so does the button.
    await act(async () => release());
    await screen.findByRole("button", { name: "Sign in to example-docs on this machine" });
    expect(screen.queryByText("Signed in. Start a new chat to use it.")).toBeNull();
    expect(screen.getByText("2 need sign-in")).toBeTruthy();
  });

  it("draws two rows that share a source and a name", async () => {
    const log = vi.spyOn(console, "error");
    reply({ connectors: [row("twin", "failed"), row("twin", "failed")] });
    mount();
    await screen.findByRole("table");
    expect(names()).toEqual(["twin", "twin"]);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("asks for a fresh read from the refresh button and keeps rows if it fails", async () => {
    reply({ connectors: [row("example-server")] });
    mount();
    await screen.findByRole("button", { name: "Show all" });
    fail(504);
    fireEvent.click(refreshButton()!);
    await screen.findByText("Claude did not answer in time.");
    expect(within(screen.getByRole("table")).getByText("example-server")).toBeTruthy();
    expect(vi.mocked(authenticatedFetch).mock.calls[1][0]).toBe(
      "/v1/hosts/one/claude-connectors?refresh=true",
    );
  });
});
