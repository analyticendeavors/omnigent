// The vault card (omnigent-ae, 2026-12-16): its states, both save paths, and where the typed
// value may be. The requests go through the app's real fetch helper, with only `fetch` faked.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerTextarea } from "@/components/composer/ChatComposer";
import { useAeVoiceSnips } from "@/hooks/useAeVoiceSnips";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";
import { AE_SECRET_ARM_MS, AE_SECRET_DOUBLE_MS, AeSecretCards } from "./AeSecretCard";
import {
  AE_SECRET_SAMPLE_ID as ID,
  AE_SECRET_SAMPLE_SESSION as CHAT,
  AE_SECRET_SAMPLE_VALUE as VALUE,
  aeSecretSample,
} from "./aeSecretSample";

type Reply = () => Response | Promise<Response>;
const refuse = (status: number, code: string, message: string) => () =>
  Response.json({ error: { code, message } }, { status });

let rows: Record<string, unknown>[];
let onSave: Reply;
let saves: { url: string; body: Record<string, unknown> }[];
let declines: string[];
let client: QueryClient;
const said: unknown[][] = [];

/** The list the server answers from now on. */
const become = (over: Record<string, unknown>) => {
  rows = [aeSecretSample(over)];
};
const ended = (state: string) => ({ state, ended_at: Date.now() / 1000 });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  rows = [aeSecretSample()];
  saves = [];
  declines = [];
  said.length = 0;
  onSave = () => {
    become(ended("stored"));
    return Response.json(rows[0]);
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/secret-requests")) return Response.json({ on: true, requests: rows });
    if (url.endsWith("/save")) {
      saves.push({ url, body: JSON.parse(init!.body as string) });
      return onSave();
    }
    if (url.endsWith("/decline")) {
      declines.push(url);
      become(ended("declined"));
      return Response.json(rows[0]);
    }
    return new Response("{}", { status: 404 });
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void said.push(args));
  }
  useChatStore.setState({ conversationId: CHAT, blocks: [], sessionHarness: "claude-native" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  useChatStore.setState({ conversationId: null, blocks: [], sessionHarness: null });
});

const tree = (sessionId: string) => (
  <QueryClientProvider client={client}>
    <AeSecretCards sessionId={sessionId} />
  </QueryClientProvider>
);
async function open() {
  client = new QueryClient();
  const view = render(tree(CHAT));
  await settle();
  return view;
}
const settle = (ms = 20) => act(() => vi.advanceTimersByTimeAsync(ms));
const field = () => screen.getByTestId<HTMLInputElement>("ae-secret-field");
const type = (value = VALUE) => fireEvent.change(field(), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
const REPLACE = "Replace smartlead-api-key";
const AGAIN = "Tap again to replace";
async function replace() {
  await press(REPLACE);
  await settle(AE_SECRET_DOUBLE_MS);
  await press(AGAIN);
}

/** Everywhere a value could be left behind, except the field element itself. */
function expectNowhere(value = VALUE) {
  const caches = [
    ...client
      .getQueryCache()
      .getAll()
      .map((q) => [q.queryKey, q.state]),
    ...client
      .getMutationCache()
      .getAll()
      .map((m) => m.state),
  ];
  expect(JSON.stringify(caches)).not.toContain(value);
  expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain(
    value,
  );
  expect(said.flat().map(String).join("\n")).not.toContain(value);
  expect(document.documentElement.outerHTML).not.toContain(value);
  expect(location.href).not.toContain(value);
  expect(JSON.stringify(useChatStore.getState())).not.toContain(value);
}

describe("asking", () => {
  it("names the agent, the key and what it replaces, with the button off while empty", async () => {
    rows = [aeSecretSample({ reason: "See [docs](https://example.com) <b>now</b>" })];
    await open();
    const card = screen.getByTestId("ae-secret-card");
    expect(card).toHaveTextContent("Claude says: See [docs](https://example.com) <b>now</b>");
    expect(card.querySelector("a")).toBeNull();
    expect(card).toHaveTextContent("replaces Apr 23");
    expect(button(REPLACE)).toBeDisabled();
    expect(field()).toHaveAttribute("type", "password");
    expect(field()).toHaveAttribute("autocomplete", "off");
    expect(field()).not.toHaveAttribute("name");
    expect(field().closest("form")).toBeNull();
    type();
    expect(card).toHaveTextContent(`${VALUE.length} characters`);
    expectNowhere();
  });

  it("uses the asking agent's own name", async () => {
    useChatStore.setState({ sessionHarness: "codex-native" });
    await open();
    expect(screen.getByTestId("ae-secret-card")).toHaveTextContent("Codex says:");
  });

  it("draws one card each, oldest first", async () => {
    rows = [
      aeSecretSample({ id: "b", name: "second-key", asked_at: 200 }),
      aeSecretSample({ id: "a", name: "first-key", asked_at: 100 }),
    ];
    await open();
    const names = screen.getAllByTestId("ae-secret-card").map((c) => c.dataset.aeSecret);
    expect(names).toEqual(["a", "b"]);
  });

  it("shows nothing to anyone but the owner", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    await open();
    expect(screen.queryByTestId("ae-secret-card")).toBeNull();
    expect(screen.queryByTestId("ae-secret-ended")).toBeNull();
  });

  it("locks while the server is saving for another tab", async () => {
    become({ state: "saving" });
    await open();
    expect(button("Saving")).toBeDisabled();
    expect(button("Not now")).toBeDisabled();
    expect(field()).toHaveAttribute("readonly");
  });
});

describe("saving", () => {
  it("saves a new name with one tap", async () => {
    become({ replaces: null });
    await open();
    expect(screen.getByTestId("ae-secret-card")).toHaveTextContent("new key");
    type();
    await press("Save to vault");
    expect(saves).toEqual([
      {
        url: `/v1/ae/secret-requests/${ID}/save`,
        body: { name: "smartlead-api-key", value: VALUE, confirm_replace: false },
      },
    ]);
    expect(screen.getByTestId("ae-secret-ended")).toHaveTextContent(
      "smartlead-api-key is in the vault. This chat never saw it.",
    );
    expectNowhere();
  });

  it("replaces only on a second tap, and not on a double click", async () => {
    await open();
    type();
    fireEvent.click(button(REPLACE));
    fireEvent.click(button(AGAIN));
    await settle();
    expect(saves).toEqual([]);
    await settle(AE_SECRET_DOUBLE_MS);
    await press(AGAIN);
    expect(saves.map((s) => s.body.confirm_replace)).toEqual([true]);
  });

  it("takes the first tap back after 5 seconds, on a new value and on leaving the card", async () => {
    await open();
    type();
    await press(REPLACE);
    await settle(AE_SECRET_ARM_MS);
    expect(button(REPLACE)).toBeEnabled();
    await press(REPLACE);
    type("other-words");
    expect(button(REPLACE)).toBeEnabled();
    await press(REPLACE);
    fireEvent.blur(button(AGAIN), { relatedTarget: button("Not now") });
    expect(button(AGAIN)).toBeEnabled();
    fireEvent.blur(button(AGAIN), { relatedTarget: document.body });
    expect(button(REPLACE)).toBeEnabled();
    expect(saves).toEqual([]);
  });

  it("treats Enter as the button: it arms a replace, and a held key never confirms", async () => {
    await open();
    fireEvent.keyDown(field(), { key: "Enter" });
    type();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(button(AGAIN)).toBeEnabled();
    await settle(AE_SECRET_DOUBLE_MS);
    fireEvent.keyDown(field(), { key: "Enter", repeat: true });
    await settle();
    expect(saves).toEqual([]);
    fireEvent.keyDown(field(), { key: "Enter" });
    await settle();
    expect(saves).toHaveLength(1);
  });

  it("leaves the Enter that ends an input method's text alone", async () => {
    rows = [aeSecretSample({ replaces: null })];
    await open();
    type();
    // fireEvent answers false when the key was taken.
    expect(fireEvent.keyDown(field(), { key: "Enter", isComposing: true })).toBe(true);
    await settle();
    expect(saves).toEqual([]);
    fireEvent.keyDown(field(), { key: "Enter" });
    await settle();
    expect(saves).toHaveLength(1);
  });

  it("sends once, locked, with the id and name the card showed", async () => {
    let finish = (_: Response) => {};
    onSave = () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      });
    await open();
    type();
    become({ name: "renamed-key" });
    await act(() => client.refetchQueries());
    await settle();
    await replace();
    expect(button("Saving")).toBeDisabled();
    expect(button("Not now")).toBeDisabled();
    expect(field()).toHaveAttribute("readonly");
    fireEvent.keyDown(field(), { key: "Enter" });
    await settle();
    expect(saves.map((s) => s.body.name)).toEqual(["smartlead-api-key"]);
    become(ended("stored"));
    finish(Response.json(rows[0]));
    await settle();
    expect(screen.queryByTestId("ae-secret-card")).toBeNull();
  });

  it("keeps the typed value when the list is read again", async () => {
    await open();
    type();
    rows = [aeSecretSample({ id: "newer", name: "another-key" }), ...rows];
    await act(() => client.refetchQueries());
    await settle();
    const mine = screen
      .getAllByTestId("ae-secret-card")
      .find((c) => c.dataset.aeSecret === ID)!
      .querySelector("input")!;
    expect(mine.value).toBe(VALUE);
  });
});

describe("a failed save", () => {
  it.each([
    [400, "bad_request", false],
    [403, "forbidden", false],
    [404, "not_found", false],
    [409, "not_open", false],
    [409, "name_mismatch", false],
    [409, "soft_deleted", false],
    [409, "confirm_replace", true],
    [409, "changed", true],
    [413, "too_large", false],
    [422, "value_refused", false],
    [422, "too_long", false],
    [422, "invalid", false],
    [502, "refused", false],
    [503, "not_reachable", true],
    [504, "unknown", false],
  ])("%i %s says why under the field, value kept: %s", async (status, code, kept) => {
    onSave = refuse(status, code, "Words from the server.");
    await open();
    type();
    await replace();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Words from the server.");
    expect(field().getAttribute("aria-describedby")).toContain(alert.id);
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field().value).toBe(kept ? VALUE : "");
    expect(button(REPLACE).matches(":disabled")).toBe(!kept);
    expectNowhere();
  });

  it("asks for the second tap again after `changed`, with the new date", async () => {
    onSave = () => {
      become({ replaces: { updated_at: new Date(2026, 4, 2, 9).getTime() / 1000 } });
      return refuse(409, "changed", "It changed.")();
    };
    await open();
    type();
    await replace();
    expect(screen.getByTestId("ae-secret-card")).toHaveTextContent("replaces May 2");
    expect(button(REPLACE)).toBeEnabled();
    expect(saves).toHaveLength(1);
  });

  it("turns a new name into a replace after `confirm_replace`", async () => {
    become({ replaces: null });
    onSave = refuse(409, "confirm_replace", "That name is taken.");
    await open();
    type();
    await press("Save to vault");
    await replace();
    expect(saves.map((s) => s.body.confirm_replace)).toEqual([false, true]);
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a proxy's page", () => new Response("<html>", { status: 502 })],
  ] as [string, Reply][])("never sends again by itself after %s", async (_, reply) => {
    onSave = reply;
    await open();
    type();
    await replace();
    expect(screen.getByRole("alert")).toHaveTextContent("still open");
    expect(field().value).toBe(VALUE);
    await settle(60_000);
    expect(saves).toHaveLength(1);
    expectNowhere();
  });

  it("shows the state the server reports after a lost connection", async () => {
    onSave = () => {
      become(ended("unknown"));
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    await open();
    type();
    await replace();
    expect(screen.getByTestId("ae-secret-ended")).toHaveTextContent(
      "Not sure smartlead-api-key was stored. Check the vault before asking again.",
    );
  });
});

describe("the value goes away", () => {
  it("on Not now, which declines", async () => {
    await open();
    type();
    const el = field();
    await press("Not now");
    expect(el.value).toBe("");
    expect(declines).toEqual([`/v1/ae/secret-requests/${ID}/decline`]);
    expect(screen.getByTestId("ae-secret-ended")).toHaveTextContent("smartlead-api-key: not now.");
  });

  it("on unmount and when the chat changes", async () => {
    const view = await open();
    type();
    const first = field();
    view.rerender(tree("conv_other"));
    await settle();
    expect(first.value).toBe("");
    expect(field()).not.toBe(first);
    type();
    const second = field();
    view.unmount();
    expect(second.value).toBe("");
  });

  it.each([
    ["saving", null],
    ["stored", " is in the vault"],
    ["declined", ": not now."],
    ["expired", ": the request expired after a day."],
    ["unknown", " was stored. Check the vault"],
  ])("when the request becomes %s elsewhere", async (state, words) => {
    await open();
    type();
    const el = field();
    become(words ? ended(state) : { state });
    await act(() => client.refetchQueries());
    await settle();
    expect(el.value).toBe("");
    if (words) expect(screen.getByTestId("ae-secret-ended")).toHaveTextContent(words);
  });
});

it("drops the ended row once the chat holds its posted line", async () => {
  become(ended("stored"));
  await open();
  expect(screen.getByTestId("ae-secret-ended")).toBeInTheDocument();
  const text = `Secret request result (${ID}): stored. smartlead-api-key is in the vault; read it.`;
  act(() =>
    useChatStore.setState({
      blocks: [
        {
          type: "user_message",
          ctx: { agent: null, depth: 0, turn: 0, timestamp: 0, responseId: "u", itemId: "u" },
          content: [{ type: "input_text", text }],
        },
      ],
    }),
  );
  expect(screen.queryByTestId("ae-secret-ended")).toBeNull();
});

it("keeps a pasted key out of the composer and its page-wide paste handler", async () => {
  const addFiles = vi.fn();
  const setValue = vi.fn();
  renderHook(() =>
    useAeVoiceSnips({
      chatId: CHAT,
      voiceOn: true,
      phase: "listening",
      cardActive: false,
      files: [],
      addFiles,
      value: "",
      setValue,
      submit: vi.fn(),
      canSend: true,
    }),
  );
  const onWindow = vi.fn();
  window.addEventListener("paste", onWindow);
  client = new QueryClient();
  render(
    <>
      {tree(CHAT)}
      <ComposerTextarea aria-label="Composer" />
    </>,
  );
  await settle();
  field().focus();
  const image = new File(["x"], "key.png", { type: "image/png" });
  const clipboardData = {
    files: [image],
    items: [{ kind: "file", type: "image/png", getAsFile: () => image }],
    getData: () => VALUE,
  };
  const allowed = fireEvent.paste(field(), { clipboardData });
  type();
  expect(allowed).toBe(true); // the browser's own paste into the field goes ahead
  expect(field().value).toBe(VALUE);
  expect(field()).toHaveFocus();
  expect(onWindow).not.toHaveBeenCalled();
  expect(addFiles).not.toHaveBeenCalled();
  expect(setValue).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLTextAreaElement>("Composer").value).toBe("");
  window.removeEventListener("paste", onWindow);
});

it("reads the waiting list again after a save", async () => {
  await open();
  const spy = vi.spyOn(client, "invalidateQueries");
  type();
  await replace();
  expect(spy).toHaveBeenCalledWith({ queryKey: AE_WAITING_QUERY_KEY });
});
