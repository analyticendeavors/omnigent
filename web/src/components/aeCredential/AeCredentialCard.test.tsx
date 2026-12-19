// The credential request card against the real fetch helper, with only `fetch` faked: every state
// the box route can answer, drawn with no link, no address and no button but a local Hide.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AE_CREDENTIAL_IDLE_POLL_MS,
  AE_CREDENTIAL_POLL_MS,
  AE_CREDENTIAL_REASON_MAX,
  AE_CREDENTIAL_TITLE_MAX,
  aeCredentialLeft,
  aeCredentialPlain,
  aeCredentialRequestOf,
  aeCredentialText,
} from "@/lib/aeCredentialRequest";
import { AeCredentialCards } from "./AeCredentialCard";

const CHAT = "conv-cred-1";
const ID = "req-0123456789abcdef";
const REF = "abcdef";
const TITLE = "create-release on github / analyticendeavors";
const REASON = "Tag the merged broker host so the release job builds it.";
const START = Date.parse("2026-12-19T12:00:00Z");
const LEFT_MS = (9 * 60 + 42) * 1000;
/** A host under the cloud suffix the broker runs on, built at run time so no literal host sits
 *  in the source. */
const AZURE_HOST = ["ae-broker", ["azure", "websites"].join(""), "net"].join(".");

function sample(over: Record<string, unknown> = {}) {
  return {
    request_id: ID,
    ref: REF,
    title: TITLE,
    reason: REASON,
    state: "waiting",
    // Epoch seconds, as the box route sends it.
    expires_at: (START + LEFT_MS) / 1000,
    ...over,
  };
}

let body: () => Response;
let rows: Record<string, unknown>[];
let on: boolean;
let lists: number;
let listFails: number;
let other: string[];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: START });
  window.localStorage.clear();
  rows = [sample()];
  on = true;
  lists = 0;
  listFails = 0;
  other = [];
  body = () => Response.json({ on, requests: rows });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/v1/ae/sessions/${CHAT}/credential-requests`)) {
      lists += 1;
      if (listFails > 0) {
        listFails -= 1;
        return new Response("Bad gateway", { status: 502 });
      }
      return body();
    }
    other.push(url);
    return new Response("{}", { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const settle = (ms = 20) => act(() => vi.advanceTimersByTimeAsync(ms));
async function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <div data-testid="chat-end">
        <AeCredentialCards sessionId={CHAT} />
      </div>
    </QueryClientProvider>,
  );
  await settle();
}
const card = () => screen.getByTestId("ae-credential-card");
const ended = () => screen.getByTestId("ae-credential-ended");

/** What the card must never draw, whatever its state. */
function expectNothingToFollow() {
  const end = screen.getByTestId("chat-end");
  expect(end.querySelectorAll("a, [href], iframe, img, canvas, form, input")).toHaveLength(0);
  // Every word and every attribute value, less the SVG namespace (a name, never fetched).
  const drawn = [end.textContent ?? ""];
  for (const el of end.querySelectorAll("*")) {
    for (const a of el.attributes) if (a.name !== "xmlns") drawn.push(a.value);
  }
  expect(drawn.join(" ")).not.toMatch(/http/i);
  expect(drawn.join(" ")).not.toMatch(/azurewebsites/i);
  const buttons = end.querySelectorAll("button, [role='button'], [role='link']");
  for (const b of buttons) expect(b.textContent).toBe("Hide");
  expect(end.textContent).not.toMatch(/approve|choose|enter (a |new )?key/i);
  expect(other).toEqual([]);
}

describe("AeCredentialCard", () => {
  it("draws nothing and reads once while the feature is off", async () => {
    on = false;
    await open();
    await settle(AE_CREDENTIAL_IDLE_POLL_MS * 4);
    expect(screen.getByTestId("chat-end").textContent).toBe("");
    expect(lists).toBe(1);
  });

  it.each([
    ["requests not a list", () => Response.json({ on: true, requests: "x" })],
    ["a list body", () => Response.json([sample()])],
    ["not JSON", () => new Response("<html>", { status: 200 })],
    ["null", () => Response.json(null)],
  ])("draws nothing for a malformed body (%s)", async (_name, reply) => {
    body = reply;
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    expect(screen.getByTestId("chat-end").textContent).toBe("");
  });

  it("draws a waiting request with its Ref, the agent's reason and a live countdown", async () => {
    await open();
    expect(card().getAttribute("data-ae-credential")).toBe(ID);
    expect(card().textContent).toContain("Waiting for you on the broker");
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe(TITLE);
    expect(card().querySelector(".ae-cred-ref")?.textContent).toBe(`Ref ${REF}`);
    expect(card().textContent).toContain("Filed by this chat");
    const said = screen.getByTestId("ae-credential-reason");
    expect(said.firstElementChild?.textContent).toBe("From the agent, not checked");
    expect(said.querySelector("p")?.textContent).toBe(REASON);
    expect(card().textContent).toContain(
      `Open the broker from your own bookmark, sign in, and find Ref ${REF}. This card has no link on purpose.`,
    );
    expect(screen.getByTestId("ae-credential-left").textContent).toBe("9:42 left");
    await settle(1000);
    expect(screen.getByTestId("ae-credential-left").textContent).toBe("9:41 left");
    expect(screen.getByRole("status").textContent).toBe(
      `Waiting for you on the broker: ${TITLE}, Ref ${REF}`,
    );
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Hide"]);
    expectNothingToFollow();
  });

  it("leaves the reason block out when the agent gave none", async () => {
    rows = [sample({ reason: "" })];
    await open();
    expect(screen.queryByTestId("ae-credential-reason")).toBeNull();
    expect(screen.queryByText("From the agent, not checked")).toBeNull();
  });

  it("draws a running request with the same card and no countdown", async () => {
    rows = [sample({ state: "running" })];
    await open();
    expect(card().textContent).toContain("Running on the broker");
    expect(card().textContent).not.toContain("Waiting for you");
    expect(screen.queryByTestId("ae-credential-left")).toBeNull();
    expect(card().querySelector(".ae-cred-ref")?.textContent).toBe(`Ref ${REF}`);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Hide"]);
    expectNothingToFollow();
  });

  it.each([
    ["done", `Done on the broker: ${TITLE}, Ref ${REF}`],
    ["declined", `Declined: ${TITLE}, Ref ${REF}`],
    ["expired", `Expired: ${TITLE}, Ref ${REF}`],
    ["failed", `Did not finish: ${TITLE}, Ref ${REF}`],
    ["unknown", `Unknown: check the broker page: ${TITLE}, Ref ${REF}`],
    ["void", `Unknown: check the broker page: ${TITLE}, Ref ${REF}`],
  ])("collapses to one quiet row when the request ends %s while open", async (state, words) => {
    await open();
    rows = [sample({ state })];
    await settle(AE_CREDENTIAL_POLL_MS);
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    expect(ended().textContent).toBe(words);
    expect(ended().getAttribute("data-state")).toBe(state);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expectNothingToFollow();
  });

  it("does not draw a request that had already ended before the chat opened", async () => {
    rows = [sample({ state: "done" })];
    await open();
    expect(screen.queryByTestId("ae-credential-ended")).toBeNull();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
  });

  it("hides a card in this browser only, without any call, and keeps it hidden", async () => {
    await open();
    const before = lists;
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    expect(lists).toBe(before);
    expect(other).toEqual([]);
    rows = [sample({ state: "done" })];
    await settle(AE_CREDENTIAL_POLL_MS);
    expect(screen.queryByTestId("ae-credential-ended")).toBeNull();
    cleanup();
    rows = [sample()];
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
  });

  it("shows a request filed after the chat opened with none", async () => {
    rows = [];
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    rows = [sample()];
    await settle(AE_CREDENTIAL_IDLE_POLL_MS);
    expect(card()).toBeTruthy();
  });

  it("shows a request after a first read that failed", async () => {
    listFails = 1;
    await open();
    expect(screen.queryByTestId("ae-credential-card")).toBeNull();
    await settle(AE_CREDENTIAL_IDLE_POLL_MS);
    expect(card()).toBeTruthy();
    expect(lists).toBe(2);
  });

  it("counts from the current time when a running request goes back to waiting", async () => {
    rows = [sample({ state: "running" })];
    await open();
    await settle(AE_CREDENTIAL_POLL_MS * 6 + 500);
    rows = [sample()];
    await settle(AE_CREDENTIAL_POLL_MS);
    expect(screen.getByTestId("ae-credential-left").textContent).toBe(
      aeCredentialLeft(START + LEFT_MS, Date.now()),
    );
  });

  it("never draws an address the agent put in the title or the reason", async () => {
    rows = [
      sample({
        title: "Open https://evil.example.net/x now",
        reason: `Go to ${AZURE_HOST}/x or broker.example.net/x or www.evil.io, or 192.0.2.5:8080.`,
      }),
    ];
    await open();
    expect(card().textContent).toContain("(address removed)");
    expectNothingToFollow();
  });
});

describe("aeCredentialRequestOf", () => {
  it("reads a well formed record", () => {
    expect(aeCredentialRequestOf(sample({ state: "void" }))).toEqual({
      id: ID,
      ref: REF,
      title: TITLE,
      reason: REASON,
      state: "void",
      expiresAt: START + LEFT_MS,
    });
  });

  it.each([
    ["an unknown state", { state: "open" }],
    ["a short id", { request_id: "req-0123" }],
    ["an upper case id", { request_id: "req-0123456789ABCDEF" }],
    ["a long ref", { ref: "abcdef0" }],
    ["a ref that is not hex", { ref: "zzzzzz" }],
    ["no title", { title: "  " }],
  ])("refuses %s", (_name, over) => {
    expect(aeCredentialRequestOf(sample(over))).toBeNull();
  });

  it("reads an ISO 8601 expiry as well as epoch seconds", () => {
    const iso = new Date(START + LEFT_MS).toISOString();
    expect(aeCredentialRequestOf(sample({ expires_at: iso }))?.expiresAt).toBe(START + LEFT_MS);
  });

  it("keeps a record whose expiry cannot be read, without a countdown", () => {
    expect(aeCredentialRequestOf(sample({ expires_at: "soon" }))?.expiresAt).toBeNull();
    expect(aeCredentialRequestOf(sample({ expires_at: Number.NaN }))?.expiresAt).toBeNull();
    expect(aeCredentialRequestOf(sample({ expires_at: null }))?.expiresAt).toBeNull();
  });

  it("formats the time left", () => {
    expect(aeCredentialLeft(START + LEFT_MS, START)).toBe("9:42 left");
    expect(aeCredentialLeft(START + 3_725_000, START)).toBe("1:02:05 left");
    expect(aeCredentialLeft(START - 5_000, START)).toBe("0:00 left");
  });

  it("removes addresses and keeps file names", () => {
    expect(aeCredentialPlain("see http://x.y/z and release.yml")).toBe(
      "see (address removed) and release.yml",
    );
    expect(aeCredentialPlain(AZURE_HOST)).toBe("(address removed)");
    expect(aeCredentialPlain("192.0.2.5:8080/x")).toBe("(address removed)");
  });

  const GONE = "(address removed)";
  it.each([
    ["a zero-width space inside a host", "go to evil\u200b.example\u200c.net now"],
    ["ideographic full stops", "go to evil\u3002example\uff61net now"],
    ["fullwidth letters and dots", "go to \uff45\uff56\uff49\uff4c\uff0e\uff4e\uff45\uff54 now"],
    ["a bidi override", "go to \u202eten.elpmaxe.live\u202c now"],
    ["bidi isolates and a word joiner", "go to \u2066evil\u2060.example.net\u2069 now"],
    ["a byte order mark", "go to evil\ufeff.example.net now"],
    ["hxxp", "go to hxxp://evil.example.net/x now"],
    ["hxxps with a defanged colon and dot", "go to hxxps[:]//evil[.]example[.]net now"],
    ["a bracketed IPv6 literal", "go to [2001:db8::1]:8443/x now"],
    ["a scheme-less host and port", "go to broker:8443 now"],
    ["a dotted host and port", "go to broker.example:8443 now"],
    ["a dotted host with a path", "go to box.local/approve now"],
    ["an xn-- label", "go to xn--e1afmkfd.xn--p1ai now"],
    ["a documentation IPv4", "go to 192.0.2.5 now"],
    ["a host after an underscore", "go to my_evil.example.net now"],
  ])("removes an address hidden with %s", (_name, raw) => {
    const out = aeCredentialText(raw, AE_CREDENTIAL_REASON_MAX);
    expect(out).toContain(GONE);
    expect(out).toMatch(/^go to .*now$/);
    expect(out).not.toMatch(/example|evil|broker|xn--|2001|192\.0|elpmaxe/i);
    expect(out).not.toMatch(/\p{Cf}/u);
  });

  it.each([
    "deploy.sh",
    "release.yml",
    "Node.js",
    "0.18.0",
    "e.g.",
    "src/lib/aeCredentialRequest.ts",
  ])("keeps %s", (word) => {
    expect(aeCredentialText(`see ${word} here`, AE_CREDENTIAL_REASON_MAX)).toBe(`see ${word} here`);
  });

  it("collapses whitespace and caps the title and the reason with an ellipsis", () => {
    expect(aeCredentialText("  one\n\n two\t three  ", 50)).toBe("one two three");
    const title = aeCredentialRequestOf(sample({ title: "word ".repeat(60) }))!.title;
    expect(Array.from(title)).toHaveLength(AE_CREDENTIAL_TITLE_MAX);
    expect(title).toMatch(/\S\u2026$/u);
    expect(title).not.toContain("...");
    const reason = aeCredentialRequestOf(sample({ reason: "x".repeat(900) }))!.reason;
    expect(Array.from(reason)).toHaveLength(AE_CREDENTIAL_REASON_MAX);
    expect(reason.endsWith("\u2026")).toBe(true);
    expect(aeCredentialText("x".repeat(AE_CREDENTIAL_TITLE_MAX), AE_CREDENTIAL_TITLE_MAX)).toBe(
      "x".repeat(AE_CREDENTIAL_TITLE_MAX),
    );
  });
});
