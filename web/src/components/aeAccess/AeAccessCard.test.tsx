// The access card (omnigent-ae, 2026-12-24): every state, the three presses, the countdown and
// the plain-text reason. Requests go through the app's real fetch helper; only `fetch` is faked.

import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";
import { AE_ACCESS_REASON_MAX, AeAccessCards } from "./AeAccessCard";
import {
  AE_ACCESS_SAMPLE_ID as ID,
  AE_ACCESS_SAMPLE_NOW as NOW,
  AE_ACCESS_SAMPLE_SESSION as CHAT,
  aeAccessSample,
  aeAccessSampleWindow,
} from "./aeAccessSample";

let rows: Record<string, unknown>[];
let presses: { url: string; init: RequestInit }[];
let onPress: () => Response | Promise<Response>;
let onList: (() => Response | Promise<Response>) | null;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW * 1000 });
  rows = [aeAccessSample()];
  presses = [];
  onPress = () => Response.json(rows[0]);
  onList = null;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/access-requests")) {
      return (await onList?.()) ?? Response.json({ on: true, requests: rows });
    }
    if (url.includes("/access-requests/")) {
      presses.push({ url, init: init! });
      return onPress();
    }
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
async function open(...shown: Record<string, unknown>[]) {
  if (shown.length) rows = shown;
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <AeAccessCards sessionId={CHAT} />
    </QueryClientProvider>,
  );
  await settle();
  return view;
}
const card = () => screen.getByTestId("ae-access-card");
const button = (name: string) => screen.getByRole("button", { name });
const names = () => screen.queryAllByRole("button").map((b) => b.textContent);
const refuse = (status: number, code: string, message: string) => () =>
  Response.json({ error: { code, message } }, { status });

describe("an open request", () => {
  it("asks to store a key", async () => {
    await open();
    expect(screen.getByRole("heading")).toHaveTextContent("Store a key in the website's vault");
    expect(card()).toHaveTextContent("example-access-token");
    expect(card()).toHaveTextContent("Frommain vault, saved today");
    expect(card()).toHaveTextContent("Closes tomorrow, 4:52");
    expect(names()).toEqual(["No", "Store it once"]);
  });

  it("dates the saved key", async () => {
    await open(aeAccessSample("store_key", { source_updated_at: NOW - 86_400 }));
    expect(card()).toHaveTextContent("saved yesterday");
    cleanup();
    await open(aeAccessSample("store_key", { source_updated_at: NOW - 9 * 86_400 }));
    expect(card()).toHaveTextContent("saved Dec 15");
  });

  it("asks to change a setting", async () => {
    await open(aeAccessSample("set_limit"));
    expect(screen.getByRole("heading")).toHaveTextContent(
      "Change one website setting: bookings a day",
    );
    expect(card()).toHaveTextContent("EXAMPLE_LIMIT");
    expect(card()).toHaveTextContent("Now200New300");
    expect(names()).toEqual(["No", "Change it once"]);
  });

  it("says when a setting has no value and no label", async () => {
    await open(aeAccessSample("set_limit", { old_value: null, setting_label: null }));
    expect(screen.getByRole("heading")).toHaveTextContent(/^Change one website setting$/);
    expect(card()).toHaveTextContent("not set, the app uses 200");
  });

  it("asks for a restart window", async () => {
    await open(aeAccessSample("restart"));
    expect(screen.getByRole("heading")).toHaveTextContent("Restart the website app");
    expect(card()).toHaveTextContent("restart, 5 times max");
    expect(card()).toHaveTextContent("when done, 60 min max");
    expect(card()).toHaveTextContent("60:00");
    expect(names()).toEqual(["No", "Allow restarts"]);
  });

  it("draws the reason as plain text and cuts a long one", async () => {
    const reason = `**now** [go](https://example.com) <b>x</b> ${"a".repeat(400)}`;
    await open(aeAccessSample("store_key", { reason }));
    expect(card()).toHaveTextContent("Claude says: **now** [go](https://example.com) <b>x</b>");
    expect(card().querySelector("a, strong")).toBeNull();
    expect(card()).not.toHaveTextContent(reason);
    expect(card().textContent).toContain(`${reason.slice(0, AE_ACCESS_REASON_MAX)}…`);
    fireEvent.click(button("Show all"));
    expect(card()).toHaveTextContent(reason);
  });

  it("shows the server's error as text", async () => {
    await open(aeAccessSample("store_key", { error: "The broker is <b>away</b>." }));
    expect(screen.getByRole("alert")).toHaveTextContent("The broker is <b>away</b>.");
  });
});

describe("a press", () => {
  it.each([
    ["Store it once", "approve"],
    ["No", "decline"],
  ])("%s sends one %s, however often it is pressed", async (name, route) => {
    let answer = (_: Response) => {};
    onPress = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await open();
    fireEvent.click(button(name));
    fireEvent.click(button(name));
    fireEvent.click(button("Store it once"));
    await settle();
    expect(presses.map((p) => p.url)).toEqual([
      expect.stringMatching(new RegExp(`/v1/ae/access-requests/${ID}/${route}$`)),
    ]);
    expect(presses[0]!.init).toMatchObject({ method: "POST", body: "{}" });
    expect(new Headers(presses[0]!.init.headers).get("content-type")).toBe("application/json");
    expect(button("No")).toBeDisabled();
    expect(button("Store it once")).toBeDisabled();
    rows = [aeAccessSample("store_key", { state: "declined", ended_at: NOW })];
    answer(Response.json(rows[0]));
    await settle();
    expect(screen.queryByTestId("ae-access-card")).toBeNull();
    expect(screen.getByTestId("ae-access-ended")).toHaveTextContent("You said no.");
  });

  it("brings the buttons back with the server's sentence", async () => {
    onPress = refuse(503, "azure_down", "Azure did not answer. Try again in a minute.");
    await open();
    fireEvent.click(button("Store it once"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Azure did not answer. Try again");
    expect(button("Store it once")).toBeEnabled();
    expect(button("No")).toBeEnabled();
  });

  it("says when the connection was lost, by what the list then tells", async () => {
    onPress = () => Promise.reject(new TypeError("gone"));
    await open();
    fireEvent.click(button("Store it once"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("nothing changed. Press again.");
    onList = () => new Response("bad gateway", { status: 502 });
    fireEvent.click(button("Store it once"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("not sure your answer arrived");
  });

  const windowed = (state: string, over = {}) =>
    aeAccessSample("restart", { state, window: aeAccessSampleWindow(), ...over });
  const over = { ended_at: NOW };
  it.each([
    ["Store it once", aeAccessSample(), { state: "running" }, "Working on it"],
    ["Store it once", aeAccessSample(), { state: "done", ...over }, "Key stored and reloaded"],
    ["No", aeAccessSample(), { state: "declined", ...over }, "You said no."],
    ["Allow restarts", aeAccessSample("restart"), windowed("active"), "Restart access is open"],
    ["End now", windowed("active"), { state: "ended", ...over }, "Restart access ended."],
  ])("%s keeps its good answer when the list then fails", async (name, before, after, text) => {
    onPress = () => {
      onList = () => new Response("bad gateway", { status: 502 });
      return Response.json({ ...before, ...after });
    };
    const { container } = await open(before);
    fireEvent.click(button(name));
    await settle();
    expect(container).toHaveTextContent(text);
    expect(names()).toEqual(after.state === "active" ? ["End now"] : []);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(presses).toHaveLength(1);
  });

  it("shows the good answer while the list is still being read", async () => {
    onPress = () => {
      onList = () => new Promise<Response>(() => {});
      return Response.json(aeAccessSample("store_key", { state: "running" }));
    };
    await open();
    // A read that is on its way during the press must not bring the old state back.
    onList = () => new Promise<Response>(() => {});
    await settle(5_100);
    fireEvent.click(button("Store it once"));
    await settle();
    expect(card()).toHaveTextContent("Working on it");
    expect(names()).toEqual([]);
  });

  it.each([
    ["no JSON", () => new Response("<html>")],
    ["a malformed row", () => Response.json({ state: "running" })],
    ["another request's row", () => Response.json(aeAccessSample("store_key", { id: "other" }))],
  ])("goes by the list when the answer is %s", async (_, answer) => {
    onPress = () => {
      rows = [aeAccessSample("store_key", { state: "running" })];
      return answer();
    };
    await open();
    fireEvent.click(button("Store it once"));
    await settle();
    expect(card()).toHaveTextContent("Working on it");
    expect(card().dataset.aeAccess).toBe(ID);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads the row again on a 409 and lets the new state speak", async () => {
    onPress = () => {
      rows = [aeAccessSample("store_key", { state: "running" })];
      return refuse(409, "not_open", "This request was answered already.")();
    };
    await open();
    fireEvent.click(button("Store it once"));
    await settle();
    expect(card()).toHaveTextContent("Working on it");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(names()).toEqual([]);
  });
});

describe("a running or open window", () => {
  const active = (over = {}) =>
    aeAccessSample("restart", { state: "active", window: aeAccessSampleWindow(over) });

  it("works without buttons, and moves on by itself", async () => {
    await open(aeAccessSample("restart", { state: "running" }));
    expect(card()).toHaveTextContent("Working on it");
    expect(names()).toEqual([]);
    rows = [active()];
    await settle(5_100);
    expect(screen.getByRole("heading")).toHaveTextContent("Restart access is open");
  });

  it("counts down each second to Closing, and only for the eye", async () => {
    await open(active());
    const ring = card().querySelector(".ae-access-ring")!;
    expect(ring).toHaveTextContent("47:12");
    expect(ring.closest("[aria-hidden]")).not.toBeNull();
    expect(card()).toHaveTextContent("example-app, 1 restart so far.");
    expect(card()).toHaveTextContent(/Closes by itself at 5:39/);
    await settle(1_000);
    expect(ring).toHaveTextContent("47:11");
    await settle(2_831_000);
    expect(ring).toHaveTextContent("0:00");
    expect(card()).toHaveTextContent("Closing");
    rows = [
      aeAccessSample("restart", {
        state: "ended",
        ended_at: NOW + 2_832,
        window: aeAccessSampleWindow({ ended_at: NOW + 2_832, restarts: 0 }),
      }),
    ];
    await settle(5_100);
    expect(screen.getByTestId("ae-access-ended")).toHaveTextContent(
      "Restart access ended. No restarts on example-app, open for 60 minutes.",
    );
  });

  it("ends on one press", async () => {
    await open(active());
    fireEvent.click(button("End now"));
    await settle();
    expect(presses.map((p) => p.url.split("/").at(-1))).toEqual(["end"]);
  });
});

describe("an ended request", () => {
  it.each([
    ["done", {}, "Key stored and reloaded, not yet proven. example-access-token"],
    [
      "partial",
      { steps: ["stored"], error: "Restart refused." },
      "Done: key stored. Restart refused.",
    ],
    [
      "failed",
      { error: "The key changed." },
      "nothing was changed. example-access-token. The key changed.",
    ],
    ["unknown", {}, "Not sure it finished."],
    ["declined", {}, "You said no."],
    ["expired", {}, "closed after a day"],
  ])("tells %s in one quiet row", async (state, over, text) => {
    await open(aeAccessSample("store_key", { state, ended_at: NOW, ...over }));
    expect(screen.getByTestId("ae-access-ended")).toHaveTextContent(text);
    expect(names()).toEqual([]);
  });

  it("does not repeat the server's sentence when the end is not known", async () => {
    const error = "Not sure what was done (steps confirmed: stored); check before asking again.";
    const over = { state: "unknown", ended_at: NOW, steps: ["stored"], error };
    await open(aeAccessSample("store_key", over));
    const said = screen.getByTestId("ae-access-ended").textContent!.replace(/\s+/g, " ").trim();
    expect(said).toBe(
      "Not sure it finished. example-access-token. Done: key stored. " +
        "Check the app before asking again.",
    );
  });

  it.each([
    ["declined", "You said no. Change one website setting: bookings a day"],
    ["expired", "The request closed after a day without an answer. Bookings a day"],
    ["failed", "It did not work, nothing was changed. Bookings a day."],
    ["unknown", "Not sure it finished. Bookings a day. Check the app before asking again."],
    ["partial", "Only part of it is done. Bookings a day."],
  ])("names a setting once when %s", async (state, text) => {
    await open(aeAccessSample("set_limit", { state, ended_at: NOW }));
    const said = screen.getByTestId("ae-access-ended").textContent!.replace(/\s+/g, " ").trim();
    expect(said).toBe(text);
  });

  it("names a declined setting that has no label", async () => {
    await open(
      aeAccessSample("set_limit", { state: "declined", ended_at: NOW, setting_label: "" }),
    );
    expect(screen.getByTestId("ae-access-ended")).toHaveTextContent(
      /^You said no. Change one website setting: EXAMPLE_LIMIT$/,
    );
  });

  it("leaves the chat after ten minutes", async () => {
    await open(aeAccessSample("store_key", { state: "done", ended_at: NOW - 601 }));
    expect(screen.queryByTestId("ae-access-ended")).toBeNull();
  });
});

describe("nothing to draw", () => {
  it.each([
    ["off", () => Response.json({ on: false, requests: [aeAccessSample()] })],
    ["an older server", () => new Response("{}", { status: 404 })],
    ["a malformed body", () => Response.json({ on: true, requests: "no" })],
    ["no JSON", () => new Response("<html>")],
  ])("%s", async (_, answer) => {
    onList = answer;
    await open();
    expect(screen.queryByTestId("ae-access-card")).toBeNull();
  });

  it("drops a malformed row and keeps the others", async () => {
    await open(
      aeAccessSample("store_key", { id: "a", secret: null }),
      aeAccessSample("set_limit", { id: "b", new_value: "300" }),
      aeAccessSample("restart", { id: "c", state: "active" }),
      aeAccessSample("restart", { id: "d", state: "paused" }),
      aeAccessSample("restart", { id: "e" }),
    );
    expect(card().dataset.aeAccess).toBe("e");
  });
});

describe("the colours", () => {
  const css = readFileSync("src/components/aeAccess/AeAccess.css", "utf8");
  const luminance = (hex: string) => {
    const part = (at: number) => {
      const c = parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it.each([
    ["light", /^\.ae-access-box \{([^}]*)\}/m],
    ["dark", /^\.dark \.ae-access-box \{([^}]*)\}/m],
  ])("keep text and edges readable in %s", (_, rule) => {
    const block = rule.exec(css)![1]!;
    const of = (name: string) => new RegExp(`--ae-a-${name}: (#[0-9a-f]{6})`).exec(block)![1]!;
    for (const text of ["ink", "bad"]) {
      expect(contrast(of(text), of("bg"))).toBeGreaterThanOrEqual(4.5);
    }
    for (const edge of [of("line"), of("icon"), of("ring"), "#8a9472"]) {
      expect(contrast(edge, of("bg"))).toBeGreaterThanOrEqual(3);
    }
  });
});
