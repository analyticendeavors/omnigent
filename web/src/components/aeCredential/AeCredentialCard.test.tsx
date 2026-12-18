// The credential approval card against the real fetch helper, with only `fetch` faked: each
// state the server can answer, and that Approve sends exactly the chosen candidate once.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_CREDENTIAL_IDLE_POLL_MS,
  aeCredentialRefusedBeforeRun,
  aeCredentialRequestOf,
} from "@/lib/aeCredentialRequest";
import { useChatStore } from "@/store/chatStore";
import { AeCredentialCards } from "./AeCredentialCard";

const CHAT = "conv-cred-1";
const ID = "req-cred-1";
const option = (id: string, label: string, ready = true) => ({
  id,
  service: "freshbooks",
  account: "ae-billing",
  operation: "create_time_entry",
  label,
  ready,
  unready_reason: ready ? null : "live provider not provisioned",
  provider: ready ? "fake" : "unprovisioned",
});
const ONE = option("fb-main", "FreshBooks billing token");
const LONG = option(
  "fb-long",
  "Analytic Endeavors billing, main company account used for client invoices and time entries",
);
function sample(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    session_id: CHAT,
    service: "freshbooks",
    account: "ae-billing",
    operation: "create_time_entry",
    reason: "Log 3.5 hours, as asked.",
    state: "open",
    match: { status: "matched", credential_id: "fb-main", candidates: ["fb-main"] },
    result: null,
    credentials: [ONE],
    ...over,
  };
}

type Reply = () => Response | Promise<Response>;
let rows: Record<string, unknown>[];
let on: boolean;
let onApprove: Reply;
let approves: Record<string, unknown>[];
let declines: number;
let lists: number;
let listFails: number;
let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  rows = [sample()];
  on = true;
  approves = [];
  declines = 0;
  lists = 0;
  listFails = 0;
  onApprove = () => {
    rows = [sample({ ...rows[0], state: "done" })];
    return Response.json(rows[0]);
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/credential-requests")) {
      lists += 1;
      if (listFails > 0) {
        listFails -= 1;
        return new Response("Bad gateway", { status: 502 });
      }
      return Response.json({ on, requests: rows });
    }
    if (url.endsWith("/approve")) {
      approves.push(JSON.parse(init!.body as string));
      return onApprove();
    }
    if (url.endsWith("/decline")) {
      declines += 1;
      rows = [sample({ ...rows[0], state: "declined" })];
      return Response.json(rows[0]);
    }
    if (url.endsWith("/import")) throw new Error("the card must never call import");
    return new Response("{}", { status: 404 });
  });
  useChatStore.setState({ conversationId: CHAT, blocks: [], sessionHarness: "claude-native" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useChatStore.setState({ conversationId: null, blocks: [], sessionHarness: null });
});

const settle = (ms = 20) => act(() => vi.advanceTimersByTimeAsync(ms));
async function open() {
  client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <AeCredentialCards sessionId={CHAT} />
    </QueryClientProvider>,
  );
  await settle();
}
const approve = () => screen.getByRole("button", { name: /Approve once|Running once/ });
const card = () => screen.getByTestId("ae-credential-card");

describe("AeCredentialCard", () => {
  it("draws nothing while the feature is off", async () => {
    on = false;
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
  });

  it("approves the unique match once, by id only, and shows the done row", async () => {
    await open();
    const scope = within(card());
    expect(scope.getByText("freshbooks")).toBeTruthy();
    expect(scope.getByText("ae-billing")).toBeTruthy();
    expect(scope.getByText("create_time_entry")).toBeTruthy();
    expect(scope.getByText("Matched")).toBeTruthy();
    expect(scope.getByText("Enter new key (not available yet)")).toBeTruthy();
    fireEvent.click(approve());
    fireEvent.click(approve());
    await settle();
    expect(approves).toEqual([{ credential_id: "fb-main" }]);
    expect(screen.getByTestId("ae-credential-ended").textContent).toContain("It ran once.");
  });

  it("opens the saved key list from Choose saved key, with the match already chosen", async () => {
    await open();
    const choose = screen.getByRole("button", { name: "Choose saved key" });
    expect(choose.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(choose);
    expect(choose.getAttribute("aria-expanded")).toBe("true");
    const radio = screen.getByRole<HTMLInputElement>("radio", { name: /FreshBooks billing/ });
    expect(radio.checked).toBe(true);
  });

  it("needs a choice when several keys fit, and sends the chosen one", async () => {
    rows = [
      sample({
        match: { status: "ambiguous", credential_id: null, candidates: ["fb-long", "fb-main"] },
        credentials: [LONG, ONE],
      }),
    ];
    await open();
    expect(screen.getByRole("group", { name: "2 saved keys fit. Choose one." })).toBeTruthy();
    expect(approve()).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("radio", { name: /main company account/ }));
    expect(approve()).toHaveProperty("disabled", false);
    fireEvent.click(approve());
    await settle();
    expect(approves).toEqual([{ credential_id: "fb-long" }]);
  });

  it("offers nothing to approve when no saved key fits", async () => {
    rows = [
      sample({
        match: { status: "missing", credential_id: null, candidates: [] },
        credentials: [],
      }),
    ];
    await open();
    expect(screen.getByText("No saved key for this account and action")).toBeTruthy();
    expect(screen.getByText("Enter new key")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(approve()).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await settle();
    expect(declines).toBe(1);
    expect(screen.getByTestId("ae-credential-ended").textContent).toContain("not now");
  });

  it("keeps Approve off while the service is not set up", async () => {
    rows = [sample({ credentials: [option("fb-main", "FreshBooks billing token", false)] })];
    await open();
    expect(screen.getByText("Not set up")).toBeTruthy();
    expect(screen.getByText(/freshbooks is not connected yet/)).toBeTruthy();
    expect(approve()).toHaveProperty("disabled", true);
    fireEvent.click(approve());
    await settle();
    expect(approves).toEqual([]);
  });

  it("shows a running request locked", async () => {
    rows = [sample({ state: "executing" })];
    await open();
    expect(approve().textContent).toBe("Running once");
    expect(approve()).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Not now" })).toHaveProperty("disabled", true);
    expect(card().getAttribute("aria-busy")).toBe("true");
  });

  it.each([
    ["unknown", "Not sure create_time_entry in freshbooks ran"],
    ["expired", "the request expired"],
    ["failed", "did not run"],
  ])("tells a request that ended %s while the chat was open", async (state, words) => {
    onApprove = () => {
      rows = [sample({ state })];
      return Response.json(
        { error: { code: "not_open", message: `This request is ${state}; nothing changed.` } },
        { status: 409 },
      );
    };
    await open();
    fireEvent.click(approve());
    await settle();
    expect(screen.getByTestId("ae-credential-ended").textContent).toContain(words);
  });

  it("says the connection was lost when no answer came, and keeps the card", async () => {
    onApprove = () => {
      throw new TypeError("Failed to fetch");
    };
    await open();
    fireEvent.click(approve());
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Not sure it ran");
    expect(card()).toBeTruthy();
  });

  it("shows a request filed after the chat opened with none", async () => {
    rows = [];
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    rows = [sample()];
    await settle(AE_CREDENTIAL_IDLE_POLL_MS);
    expect(card()).toBeTruthy();
  });

  it("shows a new request in a chat whose only request had ended", async () => {
    rows = [sample({ id: "req-old", state: "done" })];
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    rows = [sample({ id: "req-old", state: "done" }), sample()];
    await settle(AE_CREDENTIAL_IDLE_POLL_MS);
    expect(card().getAttribute("data-ae-credential")).toBe(ID);
  });

  it("reads once and stops while the feature is off", async () => {
    on = false;
    await open();
    await settle(AE_CREDENTIAL_IDLE_POLL_MS * 4);
    expect(lists).toBe(1);
  });

  it("shows a request after a first read that failed", async () => {
    listFails = 1;
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    await settle(AE_CREDENTIAL_IDLE_POLL_MS);
    expect(card()).toBeTruthy();
    expect(lists).toBe(2);
  });

  it("shows the admin check's refusal, made before anything ran", async () => {
    const message =
      "Could not check whether you can answer this request: the server's own sign-in check " +
      "did not answer. Retry in a few seconds.";
    onApprove = () => Response.json({ error: { code: "admin_unknown", message } }, { status: 503 });
    await open();
    fireEvent.click(approve());
    await settle();
    expect(screen.getByRole("alert").textContent).toBe(message);
  });

  it("stays unsure about any other 5xx", async () => {
    onApprove = () => new Response("Bad gateway", { status: 502 });
    await open();
    fireEvent.click(approve());
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Not sure it ran");
  });

  it("hides a request that had already ended before the chat opened", async () => {
    rows = [sample({ state: "done" })];
    await open();
    expect(screen.queryByTestId("ae-credential-ended")).toBeNull();
  });
});

describe("aeCredentialRequestOf", () => {
  it("drops a candidate the server did not name and a match it cannot draw", () => {
    const r = aeCredentialRequestOf(sample({ credentials: [option("other", "Not a candidate")] }));
    expect(r?.options).toEqual([]);
    expect(r?.match).toBe("missing");
  });

  it("trusts only a 4xx or a known pre-run code as a refusal", () => {
    expect(aeCredentialRefusedBeforeRun(409, "not_open")).toBe(true);
    expect(aeCredentialRefusedBeforeRun(503, "credentials_off")).toBe(true);
    expect(aeCredentialRefusedBeforeRun(503, "admin_unknown")).toBe(true);
    expect(aeCredentialRefusedBeforeRun(503, null)).toBe(false);
    expect(aeCredentialRefusedBeforeRun(500, "internal")).toBe(false);
  });

  it("refuses a record with an unknown state", () => {
    expect(aeCredentialRequestOf(sample({ state: "running" }))).toBeNull();
  });
});
