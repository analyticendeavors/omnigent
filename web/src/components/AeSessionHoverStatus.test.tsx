import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactElement, type ReactNode, useState } from "react";
import { cleanup, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));
// The family block names a lead's preset from the roles document.
vi.mock("@/hooks/useAeRoles", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAeRoles: () => ({ data: { presets: [{ id: "balanced", title: "Balanced build preset" }] } }),
}));

import { authenticatedFetch } from "@/lib/identity";
import { aeFamilies } from "@/lib/aeFamily";
import { aeFamilyTree } from "@/lib/aeFamilyTree";
import { AeFamilyContext } from "@/lib/aeFamilyView";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingCards";
import { AeSessionHoverStatus } from "./AeSessionHoverStatus";

// Open question cards by chat id, seeded into each render's waiting list.
let openCardsSeed: Record<string, number> = {};
// Chats paused on a pop-up, seeded as the list's prompt items (the one count, round 4 G2).
let promptSeed: string[] = [];

function QueryWrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const items = Object.entries(openCardsSeed).flatMap(([sid, n]) =>
      Array.from({ length: n }, (_, i) => ({
        id: `card_${sid}_${i}`,
        kind: "decide",
        session_id: sid,
      })),
    );
    for (const sid of promptSeed)
      items.push({ id: `prompt:${sid}`, kind: "prompt", session_id: sid });
    qc.setQueryData(AE_WAITING_QUERY_KEY, { items, counts: {}, total: items.length, degraded: [] });
    return qc;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: QueryWrapper });

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const call = (name: string, args: unknown) => ({
  type: "function_call",
  name,
  arguments: JSON.stringify(args),
});
const SUBAGENT = { "omnigent.wrapper": "claude-code-native-ui-subagent" };

/** Answers each session's newest items (newest first, as the server sends them) and child lists. */
function route(items: Record<string, unknown[]>, children: Record<string, unknown[]> = {}) {
  vi.mocked(authenticatedFetch).mockImplementation((input) => {
    const url = String(input);
    const kids = url.match(/^\/v1\/sessions\/([^/?]+)\/child_sessions/)?.[1];
    if (kids) return json({ object: "list", data: children[kids] ?? [] });
    const id = url.match(/^\/v1\/sessions\/([^/?]+)\/items\?/)?.[1] ?? "";
    return json({ object: "list", data: [...(items[id] ?? [])].reverse(), has_more: false });
  });
}

const NOW = Date.now();

beforeEach(() => {
  openCardsSeed = {};
  promptSeed = [];
  vi.mocked(authenticatedFetch).mockReset();
  // These cases cover cost mode; tokens is the default.
  window.localStorage.setItem("omnigent:ae-spend-display", "cost");
});
afterEach(cleanup);

describe("AeSessionHoverStatus", () => {
  it("names a waiting session's question", async () => {
    route({
      conv_a: [call("AskUserQuestion", { questions: [{ question: "Force the deploy now?" }] })],
    });
    render(
      <AeSessionHoverStatus
        sessionId="conv_a"
        state={{ kind: "awaiting", count: 1 }}
        updatedAt={NOW - 360_000}
      />,
    );
    const status = screen.getByTestId("ae-hover-status");
    expect(status).toHaveTextContent("Waiting on you");
    await waitFor(() => expect(status).toHaveTextContent("Asks: Force the deploy now?"));
  });

  it("names a stopped chat's open question card, not a permission request", () => {
    render(
      <AeSessionHoverStatus
        sessionId="conv_a"
        state={{ kind: "awaiting", count: 0, cards: 2 }}
        updatedAt={NOW}
      />,
    );
    const status = screen.getByTestId("ae-hover-status");
    expect(status).toHaveTextContent("Waiting on you");
    expect(status).toHaveTextContent("Asks: 2 question cards");
    expect(status).not.toHaveTextContent("permission request");
  });

  it("names the step a permission request holds when no question is open", async () => {
    route({ conv_a: [call("Bash", { description: "Deploy" })] });
    render(
      <AeSessionHoverStatus
        sessionId="conv_a"
        state={{ kind: "awaiting", count: 1 }}
        updatedAt={NOW}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("ae-hover-status")).toHaveTextContent("Approve: Deploy"),
    );
  });

  it("lists up to two running agents with their newest steps", async () => {
    const child = (id: string, tool: string, busy = true) => ({
      id,
      title: `general-purpose:${id}`,
      tool,
      session_name: id,
      labels: SUBAGENT,
      current_task_status: busy ? "in_progress" : "completed",
      busy,
    });
    route(
      {
        conv_b: [call("Bash", { description: "Run the relink tests" })],
        conv_c: [call("Read", { file_path: "/x/AdminHostCard.tsx" })],
      },
      {
        conv_p: [
          child("conv_b", "Build host relink helper"),
          child("conv_c", "Review the tile"),
          child("conv_d", "Third agent"),
          child("conv_e", "Done agent", false),
        ],
      },
    );
    render(
      <AeSessionHoverStatus
        sessionId="conv_p"
        state={{ kind: "waiting", agents: 3, sinceEventMs: null }}
        updatedAt={NOW - 40_000}
      />,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("ae-hover-status-agent").map((r) => r.textContent)).toEqual([
        "Build host relink helper· Run the relink tests",
        "Review the tile· Reading AdminHostCard.tsx",
      ]),
    );
    expect(screen.getByTestId("ae-hover-status")).toHaveTextContent("Waiting on 3 agents");
    expect(screen.getByText("1 more in the Agents tab")).toBeTruthy();
  });

  it("shows an idle session's last reply and a quiet session's last step", async () => {
    route({
      conv_i: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "PR 153 is live." }],
        },
      ],
      conv_q: [call("Bash", { description: "Render the tour" })],
    });
    render(<AeSessionHoverStatus sessionId="conv_i" state={null} updatedAt={NOW - 720_000} />);
    render(
      <AeSessionHoverStatus
        sessionId="conv_q"
        state={{ kind: "quiet", quietForMs: 540_000 }}
        updatedAt={NOW - 540_000}
      />,
    );
    await waitFor(() => {
      const [idle, quiet] = screen.getAllByTestId("ae-hover-status");
      expect(idle).toHaveTextContent("IdleLast reply: PR 153 is live.");
      expect(quiet).toHaveTextContent("Quiet for 9mLast step: Render the tour");
    });
  });

  it("names a failed session's error, not its last reply", async () => {
    route({
      conv_f: [
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] },
        { type: "error", title: "Runner disconnected", message: "x" },
      ],
    });
    render(<AeSessionHoverStatus sessionId="conv_f" state={{ kind: "error" }} updatedAt={NOW} />);
    await waitFor(() =>
      expect(screen.getByTestId("ae-hover-status")).toHaveTextContent(
        "Stopped with an errorError: Runner disconnected",
      ),
    );
  });

  it("fetches nothing for a scheduled session", () => {
    route({});
    render(
      <AeSessionHoverStatus
        sessionId="conv_s"
        state={{ kind: "scheduled", at: NOW + 3_600_000, waker: "the hourly check-in" }}
        updatedAt={NOW}
      />,
    );
    expect(screen.getByTestId("ae-hover-status")).toHaveTextContent(
      /^Paused; the hourly check-in wakes it/,
    );
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  describe("third line", () => {
    const usage = (model: string, input: number, output: number) => ({
      id: "x",
      reasoning_effort: "medium",
      model_override: "claude-opus-4-8",
      usage_by_model: {
        [model]: { input_tokens: input, output_tokens: output, total_cost_usd: 1.64 },
      },
    });
    // A Claude native row: cost only.
    const costOnly = (cost: number) => ({
      id: "x",
      reasoning_effort: "medium",
      model_override: "claude-haiku-4-5",
      usage_by_model: { "claude-haiku-4-5": { total_cost_usd: cost } },
    });
    const row = (id: string, labels: Record<string, string>, title: string) =>
      ({ id, title, labels }) as never;
    const familyView = (rows: never[], withOpeners = false) => ({
      families: aeFamilies(rows),
      display: withOpeners ? aeFamilies(rows, false, true) : undefined,
      dots: true,
      filter: null,
      onFilter: () => {},
    });
    const answerUsage = () =>
      vi.mocked(authenticatedFetch).mockImplementation((input) => {
        const url = String(input);
        const id = url.match(/^\/v1\/sessions\/([^/?]+)\?/)?.[1];
        if (id) return json(usage("claude-sonnet-5-5", 100_000, 16_400));
        return json({ object: "list", data: [], has_more: false });
      });

    it("shows a started session's role, model, effort, tokens and starter", async () => {
      answerUsage();
      const rows = [
        row("lead", {}, "PR3 lead"),
        row("kid", { "ae.orch": "lead", "ae.role": "builder" }, "Kid"),
      ];
      const view = familyView(rows);
      render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="kid"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{ "ae.orch": "lead", "ae.role": "builder" }}
          />
        </AeFamilyContext.Provider>,
      );
      const line = screen.getByTestId("ae-hover-role-line");
      expect(line).toHaveTextContent("Builder");
      await waitFor(() =>
        expect(line).toHaveTextContent("Opus 4.8 · medium · $1.64 · 116.4k tokens"),
      );
      expect(screen.getByTestId("ae-hover-started-by")).toHaveTextContent("Started by PR3 lead");
    });

    it.each([
      ["tokens", "Opus 4.8 · medium · 116.4k tokens"],
      ["off", "Opus 4.8 · medium"],
    ])("shows the %s setting on the role line", async (mode, text) => {
      window.localStorage.setItem("omnigent:ae-spend-display", mode);
      answerUsage();
      const view = familyView([row("kid", { "ae.orch": "lead", "ae.role": "builder" }, "Kid")]);
      render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="kid"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{ "ae.orch": "lead", "ae.role": "builder" }}
          />
        </AeFamilyContext.Provider>,
      );
      const line = screen.getByTestId("ae-hover-role-line");
      await waitFor(() => expect(line).toHaveTextContent(text));
      expect(line.textContent).not.toContain("$");
      if (mode === "off") expect(line.textContent).not.toContain("tokens");
    });

    it.each([
      [71.25, "Haiku 4.5 · medium · $71.25"],
      [0, "Haiku 4.5 · medium · $0"],
    ])("shows cost and no tokens for a cost-only row of %s", async (cost, text) => {
      vi.mocked(authenticatedFetch).mockImplementation((input) =>
        /^\/v1\/sessions\/[^/?]+\?/.test(String(input))
          ? json(costOnly(cost))
          : json({ object: "list", data: [], has_more: false }),
      );
      const view = familyView([row("kid", { "ae.orch": "lead", "ae.role": "builder" }, "Kid")]);
      render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="kid"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{ "ae.orch": "lead", "ae.role": "builder" }}
          />
        </AeFamilyContext.Provider>,
      );
      const line = screen.getByTestId("ae-hover-role-line");
      await waitFor(() => expect(line).toHaveTextContent(text));
      expect(line.textContent).not.toContain("tokens");
    });

    it("falls back to tokens for the child and the lead line when no cost is reported", async () => {
      vi.mocked(authenticatedFetch).mockImplementation((input) =>
        /^\/v1\/sessions\/[^/?]+\?/.test(String(input))
          ? json({
              id: "x",
              reasoning_effort: "medium",
              model_override: "claude-opus-4-8",
              usage_by_model: {
                "claude-opus-4-8": { input_tokens: 100_000, output_tokens: 16_400 },
              },
            })
          : json({ object: "list", data: [], has_more: false }),
      );
      const rows = [
        row("lead", {}, "PR3 lead"),
        row("kid", { "ae.orch": "lead", "ae.role": "builder" }, "Kid"),
      ];
      const view = familyView(rows);
      const kid = render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="kid"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{ "ae.orch": "lead", "ae.role": "builder" }}
          />
        </AeFamilyContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-role-line").textContent).toBe(
          "BuilderOpus 4.8 · medium · 116.4k tokens",
        ),
      );
      kid.unmount();
      render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="lead"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{}}
          />
        </AeFamilyContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-family-spend").textContent).toBe("Tokens232.8k"),
      );
      expect(screen.getByTestId("ae-hover-family-sessions").textContent).toBe("Sessions1 open");
      // The family block sits above the status block.
      const family = screen.getByTestId("ae-hover-family");
      expect(
        family.compareDocumentPosition(screen.getByTestId("ae-hover-status")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByTestId("ae-hover-role-line")).toBeNull();
    });

    it("names a lead's preset, in full on hover, and only when the preset is known", async () => {
      answerUsage();
      const view = familyView([row("lead", {}, "PR3 lead"), row("a", { "ae.orch": "lead" }, "A")]);
      const lead = (preset: string) => (
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="lead"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{ "ae.preset": preset }}
          />
        </AeFamilyContext.Provider>
      );
      const known = render(lead("balanced"));
      const preset = screen.getByTestId("ae-hover-family-preset");
      expect(preset.textContent).toBe("PresetBalanced build preset");
      expect(preset).toHaveAttribute("title", "Balanced build preset");
      known.unmount();
      render(lead("gone"));
      expect(screen.getByTestId("ae-hover-family")).toBeInTheDocument();
      expect(screen.queryByTestId("ae-hover-family-preset")).toBeNull();
    });

    it("shows a lead's session count and family total", async () => {
      answerUsage();
      const rows = [
        row("lead", {}, "PR3 lead"),
        row("a", { "ae.orch": "lead" }, "A"),
        row("b", { "ae.orch": "lead" }, "B"),
      ];
      const view = familyView(rows);
      render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId="lead"
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={{}}
          />
        </AeFamilyContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-family-spend").textContent).toBe("Cost$4.92"),
      );
      expect(screen.getByTestId("ae-hover-family-sessions").textContent).toBe("Sessions2 open");
    });

    const hover = (
      rows: never[],
      sessionId: string,
      labels: Record<string, string> = {},
      drawnUnderOpener = false,
    ) => {
      const view = familyView(rows, drawnUnderOpener);
      return render(
        <AeFamilyContext.Provider value={view}>
          <AeSessionHoverStatus
            sessionId={sessionId}
            state={{ kind: "idle" } as never}
            updatedAt={NOW}
            labels={labels}
          />
        </AeFamilyContext.Provider>,
      );
    };
    const kid = (id: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        title: `Kid ${id}`,
        labels: { "ae.orch": "lead", "ae.role": "builder" },
        updated_at: 1,
        ...extra,
      }) as never;

    it("lists a lead's open sessions, waiting first, then working, and counts the rest", () => {
      answerUsage();
      promptSeed = ["c"];
      hover(
        [
          row("lead", {}, "PR3 lead"),
          kid("a"),
          kid("b", { status: "running" }),
          kid("c", { pending_elicitations_count: 1 }),
          kid("d"),
          kid("e"),
          kid("f", { labels: { "ae.orch": "lead", "ae.status": "reference" } }),
        ],
        "lead",
      );
      expect(screen.getByTestId("ae-hover-family-sessions").textContent).toBe(
        "Sessions5 open \u00b7 1 closed",
      );
      const items = within(screen.getByTestId("ae-hover-family-open")).getAllByRole("listitem");
      expect(items.map((li) => li.getAttribute("data-state"))).toEqual([
        "waiting",
        "working",
        "idle",
        "idle",
        null,
      ]);
      expect(items[0].textContent).toBe("BKid cwaits on you");
      expect(screen.getByTestId("ae-hover-family-more").textContent).toBe("+1 more");
    });

    describe("a handoff chat opened by the lead", () => {
      const handoffRows = () => [
        row("lead", {}, "PR3 lead"),
        kid("a"),
        row("handoff", { "ae.orch": "1", "ae.opened_by": "lead" }, "Handoff"),
        kid("c", { labels: { "ae.orch": "handoff", "ae.role": "builder" } }),
      ];

      it("counts, lists and totals only the lead and its own helpers", async () => {
        answerUsage();
        hover(handoffRows(), "lead");
        expect(screen.getByTestId("ae-hover-family-sessions").textContent).toBe("Sessions1 open");
        const items = within(screen.getByTestId("ae-hover-family-open")).getAllByRole("listitem");
        expect(items.map((li) => li.textContent)).toEqual(["BKid aidle"]);
        await waitFor(() =>
          expect(screen.getByTestId("ae-hover-family-spend").textContent).toBe("Cost$3.28"),
        );
      });

      it("counts a nested handoff chat's archived helper as the same chat counts at the top", () => {
        answerUsage();
        const archived = kid("old", {
          archived: true,
          labels: { "ae.orch": "handoff", "ae.role": "builder" },
        });
        const sessionsRow = (opener: Record<string, string>) => {
          const rows = [
            row("lead", {}, "PR3 lead"),
            kid("a"),
            row("handoff", { "ae.orch": "1", ...opener }, "Handoff"),
            kid("c", { labels: { "ae.orch": "handoff", "ae.role": "builder" } }),
          ];
          const { tree } = aeFamilyTree(rows as never[], aeFamilies(rows, false, true), {
            folded: new Set(),
            byLead: false,
            plain: aeFamilies(rows),
            closed: {
              archived: new Map([["handoff", [archived]]]),
              open: new Set(),
              all: new Set(),
            },
          });
          const view = Object.assign(familyView(rows), { tree });
          render(
            <AeFamilyContext.Provider value={view}>
              <AeSessionHoverStatus
                sessionId="handoff"
                state={{ kind: "idle" } as never}
                updatedAt={NOW}
                labels={{ "ae.orch": "1", ...opener }}
              />
            </AeFamilyContext.Provider>,
          );
          const text = screen.getByTestId("ae-hover-family-sessions").textContent;
          cleanup();
          return text;
        };
        const top = sessionsRow({});
        expect(top).toBe("Sessions1 open \u00b7 1 closed");
        expect(sessionsRow({ "ae.opened_by": "lead" })).toBe(top);
      });

      it("reads Opened by when the chat is drawn under its opener", () => {
        answerUsage();
        const rows = handoffRows();
        hover(rows, "handoff", { "ae.orch": "1", "ae.opened_by": "lead" }, true);
        expect(screen.getByTestId("ae-hover-started-by")).toHaveTextContent("Opened by PR3 lead");
      });
    });

    it("says a stopped session with an open question card waits on you, a running one works", () => {
      answerUsage();
      openCardsSeed = { a: 1, b: 1 };
      hover(
        [row("lead", {}, "PR3 lead"), kid("a"), kid("b", { status: "running" }), kid("d")],
        "lead",
      );
      const items = within(screen.getByTestId("ae-hover-family-open")).getAllByRole("listitem");
      expect(items.map((li) => li.getAttribute("data-state"))).toEqual([
        "waiting",
        "working",
        "idle",
      ]);
    });

    it("shows tokens and cost as two rows when Spend shows Both", async () => {
      window.localStorage.setItem("omnigent:ae-spend-display", "both");
      answerUsage();
      hover([row("lead", {}, "PR3 lead"), kid("a")], "lead");
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-family-spend-cost").textContent).toBe("Cost$3.28"),
      );
      expect(screen.getByTestId("ae-hover-family-spend-tokens").textContent).toBe("Tokens232.8k");
      expect(screen.queryByTestId("ae-hover-family-spend")).toBeNull();
    });

    it("shows a child's own sessions under Its sessions, and nothing for a child with none", () => {
      answerUsage();
      const rows = [
        row("lead", {}, "PR3 lead"),
        kid("a"),
        kid("g", { labels: { "ae.orch": "a", "ae.role": "helper" } }),
      ];
      const view = hover(rows, "a", { "ae.orch": "lead", "ae.role": "builder" });
      const block = screen.getByTestId("ae-hover-family");
      expect(block.getAttribute("data-kind")).toBe("own");
      expect(block.textContent).toContain("Its sessions");
      expect(screen.getByTestId("ae-hover-family-sessions").textContent).toBe("Sessions1 open");
      view.unmount();
      hover(rows, "g", { "ae.orch": "a", "ae.role": "helper" });
      expect(screen.queryByTestId("ae-hover-family")).toBeNull();
    });

    it("says where a raised helper started, when, that its cap is reached, and why", async () => {
      answerUsage();
      const labels = {
        "ae.orch": "lead",
        "ae.role": "helper",
        "ae.model_start": "claude-haiku-5-5|low",
        "ae.raises": "1",
        "ae.raise_cap": "1",
        "ae.model_last": JSON.stringify({
          f: ["claude-haiku-5-5", "low"],
          t: ["claude-opus-4-8", "medium"],
          k: "r",
          r: "Needs a deeper read of the diff.",
          a: Math.floor(NOW / 1000) - 3600,
        }),
      };
      hover([row("lead", {}, "PR3 lead"), row("kid", labels, "Kid")], "kid", labels);
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-raise-line").textContent).toBe(
          "\u2191Raised from Haiku low \u00b7 1h ago \u00b7 cap reached",
        ),
      );
      const reason = screen.getByTestId("ae-hover-raise-reason");
      expect(reason.textContent).toBe("Needs a deeper read of the diff.");
      expect(reason.getAttribute("title")).toBe("Needs a deeper read of the diff.");
    });

    it("adds no raise line once a helper runs where it started", async () => {
      answerUsage();
      const labels = {
        "ae.orch": "lead",
        "ae.role": "helper",
        "ae.model_start": "claude-opus-4-8|medium",
        "ae.raises": "1",
      };
      hover([row("lead", {}, "PR3 lead"), row("kid", labels, "Kid")], "kid", labels);
      await waitFor(() =>
        expect(screen.getByTestId("ae-hover-role-line").textContent).toMatch(/Opus/),
      );
      expect(screen.queryByTestId("ae-hover-raise-line")).toBeNull();
    });

    it("adds no line to a plain session", () => {
      route({});
      render(
        <AeSessionHoverStatus
          sessionId="solo"
          state={{ kind: "idle" } as never}
          updatedAt={NOW}
          labels={{}}
        />,
      );
      expect(screen.queryByTestId("ae-hover-role-line")).toBeNull();
      expect(screen.queryByTestId("ae-hover-family")).toBeNull();
    });
  });
});
