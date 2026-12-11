import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  snapshot: { loading: false } as Record<string, unknown>,
  snapshotArgs: [] as unknown[],
  refresh: vi.fn(),
  codex: {} as Record<string, unknown>,
  codexEnabled: [] as boolean[],
  refetch: vi.fn(),
  signIn: vi.fn(),
}));

vi.mock("@/hooks/useSession", () => ({ useSession: () => ({ session: state.session }) }));
vi.mock("@/components/aeContextUsage", () => ({
  aeContextIdentity: (h: string | null, m: string | null) => `${h ?? ""}:${m ?? ""}`,
  useAeContextSnapshot: (...args: unknown[]) => {
    state.snapshotArgs.push(args);
    return { ...state.snapshot, refresh: state.refresh };
  },
}));
vi.mock("@/lib/aeBoxSignIn", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  aeBoxSignIn: state.signIn,
}));
vi.mock("./aeRailQueries", () => ({
  useAeRailCodexMcp: (_id: string, enabled: boolean) => {
    state.codexEnabled.push(enabled);
    return { isFetching: false, refetch: state.refetch, error: null, ...state.codex };
  },
}));

import { useAeSessionRailStore } from "@/lib/aeSessionRail";
import { AeRailConnectors } from "./AeRailConnectors";

beforeEach(() => {
  state.session = null;
  state.snapshot = { loading: false };
  state.snapshotArgs = [];
  state.refresh.mockReset();
  state.codex = {};
  state.codexEnabled = [];
  state.refetch.mockReset();
  useAeSessionRailStore.setState({ open: true, folded: { connectors: false } });
});
afterEach(cleanup);

describe("AeRailConnectors", () => {
  it("lists Claude Code servers from the shared snapshot, failed first", () => {
    state.session = { harness: "claude-native", llmModel: "claude-opus-5-5" };
    state.snapshot = {
      loading: false,
      data: {
        available: true,
        observedAt: new Date().toISOString(),
        mcpServers: [
          { name: "ae", status: "connected" },
          { name: "omnigent", status: "connected" },
          { name: "raymcp", status: "failed" },
          { name: "github", status: "needs-auth" },
        ],
      },
    };
    render(<AeRailConnectors sessionId="s1" />);
    expect(state.snapshotArgs.at(-1)).toEqual([
      "s1",
      { enabled: true, identity: "claude-native:claude-opus-5-5" },
    ]);
    expect(state.codexEnabled.at(-1)).toBe(false);
    const names = screen.getAllByTitle(/: /).map((row) => row.getAttribute("title"));
    expect(names).toEqual([
      "raymcp: failed",
      "github: needs sign-in",
      "ae: connected",
      "omnigent: connected",
    ]);
    expect(screen.getByText("1 of 4 failed").className).toContain("text-destructive");
    expect(screen.getByText("Checked just now")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh connector status" }));
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  function renderClaude(mcpServers: { name: string; status: string }[]) {
    state.session = { harness: "claude-native" };
    state.snapshot = {
      loading: false,
      data: { available: true, observedAt: new Date().toISOString(), mcpServers },
    };
    return render(<AeRailConnectors sessionId="s1" />);
  }

  it("gives a claude.ai connector that needs sign-in a link and a help line", () => {
    renderClaude([
      { name: "claude.ai task-store", status: "needs-auth" },
      { name: "claude.ai ae-rules", status: "connected" },
    ]);
    const link = screen.getByRole("link", {
      name: "Sign in to claude.ai task-store, opens in your browser",
    });
    expect(link.getAttribute("href")).toBe("https://claude.ai/customize/connectors");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    const row = screen.getByTitle("claude.ai task-store: needs sign-in");
    expect(row.nextElementSibling?.textContent).toBe("Opens claude.ai. Start a new chat after.");
    expect(screen.getByText("needs sign-in").className).toBe("sr-only");
    expect(screen.getByText("1 needs sign-in").className).toContain("text-amber-700");
  });

  it("keeps the words, with no link, for any other server that needs sign-in", () => {
    renderClaude([
      { name: "plaud-test", status: "needs-auth" },
      { name: "claude.ai ae-rules", status: "connected" },
    ]);
    expect(screen.getByText("needs sign-in").className).not.toContain("sr-only");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Opens claude\.ai/)).toBeNull();
    expect(screen.getByText("1 needs sign-in")).toBeTruthy();
  });

  it("gives a server added on the host a Sign in button whose steps open under the row", async () => {
    state.signIn.mockReset();
    state.signIn
      .mockResolvedValueOnce({
        status: "started",
        run_id: "r".repeat(24),
        link: "https://auth.example.com/authorize?state=s",
        expires_in: 600,
      })
      .mockResolvedValueOnce({ status: "connected" });
    renderClaude([
      { name: "claude.ai example", status: "needs-auth" },
      { name: "example-docs", status: "needs-auth" },
      { name: "example-ok", status: "connected" },
    ]);
    state.session = { ...state.session, hostId: "host_1" };
    cleanup();
    const view = render(<AeRailConnectors sessionId="s1" />);
    // The claude.ai row keeps its link and words.
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Sign in to claude.ai example, opens in your browser",
    ]);
    const row = screen.getByTitle("example-docs: needs sign-in");
    expect(row.nextElementSibling?.textContent).toBe(
      "Signs in on this machine, for servers added here.",
    );
    expect(screen.getByText("2 need sign-in")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Sign in to example-docs on this machine" }),
    );
    expect(screen.getByTitle("example-docs: signing in")).toBeTruthy();
    expect(screen.getByText("signing in").className).toContain("text-amber-700");
    expect(state.signIn).toHaveBeenCalledWith("host_1", "start", { name: "example-docs" });
    await screen.findByText("auth.example.com");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "http://localhost:5/callback?code=c&state=s" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    const done = await screen.findByText("Signed in. Start a new chat to use it.");
    expect(done.previousElementSibling?.getAttribute("title")).toBe("example-docs: connected");
    expect(screen.getByText("1 needs sign-in")).toBeTruthy();
    expect(state.refresh).toHaveBeenCalledTimes(1);
    // This chat's Claude still says needs-auth until a new chat: the note stays.
    const read = (status: string, at: number) => {
      state.snapshot = {
        loading: false,
        data: {
          available: true,
          observedAt: new Date(Date.now() + at).toISOString(),
          mcpServers: [
            { name: "claude.ai example", status: "needs-auth" },
            { name: "example-docs", status },
            { name: "example-ok", status: "connected" },
          ],
        },
      };
      view.rerender(<AeRailConnectors sessionId="s1" />);
    };
    read("needs-auth", 1000);
    expect(screen.getByText("Signed in. Start a new chat to use it.")).toBeTruthy();
    expect(screen.getByTitle("example-docs: connected")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sign in to example-docs/ })).toBeNull();
    expect(screen.getByText("1 needs sign-in")).toBeTruthy();
    // Any other status clears it, and the row reads what the chat's Claude says.
    read("failed", 2000);
    expect(screen.queryByText("Signed in. Start a new chat to use it.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Sign in to example-docs/ })).toBeNull();
    expect(screen.getByTitle("example-docs: failed")).toBeTruthy();
  });

  it("counts every server that needs sign-in, and lets a failure win", () => {
    const waiting = [
      { name: "claude.ai task-store", status: "needs-auth" },
      { name: "plaud-test", status: "needs-auth" },
    ];
    renderClaude(waiting);
    expect(screen.getByText("2 need sign-in")).toBeTruthy();
    cleanup();
    renderClaude([...waiting, { name: "claude.ai x", status: "failed" }]);
    expect(screen.getByText("1 of 3 failed").className).toContain("text-destructive");
    expect(screen.queryByText(/\d needs? sign-in/)).toBeNull();
    // The failed claude.ai row gets no link: only the one that needs sign-in has it.
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Sign in to claude.ai task-store, opens in your browser",
    ]);
  });

  it("leaves a Codex report as it was, whatever a server is named", () => {
    state.session = { harness: "codex-native" };
    state.codex = {
      data: {
        available: true,
        observedAt: null,
        servers: [
          { name: "claude.ai x", status: "needs-auth" },
          { name: "playwright", status: "connected" },
        ],
      },
    };
    render(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText("needs sign-in").className).not.toContain("sr-only");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Opens claude\.ai/)).toBeNull();
    expect(screen.getByText("1 connected")).toBeTruthy();
    expect(screen.queryByText(/\d needs? sign-in/)).toBeNull();
  });

  it("does not probe while folded but keeps the cached summary", () => {
    state.session = { harness: "claude-native" };
    state.snapshot = {
      loading: false,
      data: {
        available: true,
        observedAt: new Date().toISOString(),
        mcpServers: [{ name: "ae", status: "connected" }],
      },
    };
    useAeSessionRailStore.setState({ folded: { connectors: true } });
    render(<AeRailConnectors sessionId="s1" />);
    expect(state.snapshotArgs.at(-1)).toEqual([
      "s1",
      { enabled: false, identity: "claude-native:" },
    ]);
    expect(screen.getByText("1 connected")).toBeTruthy();
    expect(screen.queryByText("ae")).toBeNull();
  });

  it("passes on the snapshot's reason when Claude cannot be read", () => {
    state.session = { harness: "claude-native" };
    state.snapshot = {
      loading: false,
      data: { available: false, reason: "No live Claude process for this session." },
    };
    render(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText("No live Claude process for this session.")).toBeTruthy();
  });

  it("keeps checking, with no error, while Claude starts", () => {
    state.session = { harness: "claude-native" };
    state.snapshot = {
      loading: true,
      pending: true,
      data: { available: false, pending: true, reason: "Claude is starting." },
    };
    render(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText("Checking connectors…")).toBeTruthy();
    expect(screen.queryByText("Claude is starting.")).toBeNull();
  });

  it("says when the runner reports no servers field yet", () => {
    state.session = { harness: "claude-native" };
    state.snapshot = { loading: false, data: { available: true, observedAt: "x" } };
    render(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText(/No connector report yet\. Refresh to check/)).toBeTruthy();
  });

  it("shows Codex servers from its startup report", () => {
    state.session = { harness: "codex-native" };
    state.codex = {
      data: {
        available: true,
        observedAt: null,
        servers: [
          { name: "playwright", status: "connected" },
          { name: "slow", status: "pending" },
        ],
      },
    };
    render(<AeRailConnectors sessionId="s1" />);
    expect(state.codexEnabled.at(-1)).toBe(true);
    expect(state.snapshotArgs.at(-1)).toEqual([
      null,
      { enabled: false, identity: "codex-native:" },
    ]);
    expect(screen.getByTitle("slow: starting")).toBeTruthy();
    expect(screen.getByTitle("playwright: connected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh connector status" }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it("shows a Codex error and the empty report", () => {
    state.session = { harness: "codex-native" };
    state.codex = { error: new Error("Connector status needs edit access to this session.") };
    const { rerender } = render(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText("Connector status needs edit access to this session.")).toBeTruthy();
    state.codex = { data: { available: false, servers: [], observedAt: null } };
    rerender(<AeRailConnectors sessionId="s1" />);
    expect(screen.getByText(/Codex reports its MCP servers as it starts/)).toBeTruthy();
  });

  it("says which harnesses report connectors", () => {
    state.session = { harness: "claude-sdk" };
    render(<AeRailConnectors sessionId="s1" />);
    expect(
      screen.getByText("Connector status is reported for Claude Code and Codex sessions."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refresh connector status" })).toBeNull();
  });
});
