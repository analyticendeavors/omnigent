// Number 16 of the held message tests (the other fifteen are the server's,
// packages/ae_omni_policies/tests/test_held_messages.py in omnigent-ae).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const copyMock = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));
const toastMock = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ showToast: toastMock }));

import { AeHeldMessages } from "@/components/AeHeldMessages";
import { aeComposerInsert } from "@/lib/aeComposerInsert";
import { aeResetHeldMemory, type AeHold } from "@/lib/aeHeldMessages";
import { useVoiceLogInsert } from "@/lib/aeVoiceLog";

const line = (id: string, text: string, over: { unsure?: boolean; file?: string } = {}) => ({
  id,
  unsure: over.unsure ?? false,
  event: {
    type: "message",
    data: {
      content: [
        { type: "input_text", text },
        ...(over.file ? [{ type: "input_image", file_id: over.file }] : []),
      ],
    },
  },
});

const LEASE_MS = 60_000;
const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

/** The server's give-back routes over these holds. `lostAcks` acknowledgements never arrive. */
function serve(holds: AeHold[], lostAcks = 0) {
  const calls: string[] = [];
  const claims = new Map<string, { id: string; at: number; before: boolean }>();
  let left = holds;
  let lost = lostAcks;
  let made = 0;
  const claim = (id: string, takeId?: string) => {
    const found = left.find((h) => h.id === id);
    if (!found) return json(404, {});
    const lines = found.lines.filter((l) => !l.unsure);
    const old = claims.get(id);
    const busy = takeId ? old?.id !== takeId : old && Date.now() - old.at < LEASE_MS;
    if (found.state !== "returned" || lines.length === 0 || busy) return json(409, {});
    const mine =
      takeId && old
        ? { ...old, at: Date.now() }
        : { id: `t${++made}`, at: Date.now(), before: !!old };
    claims.set(id, mine);
    return json(200, {
      hold: { ...found, lines },
      take_id: mine.id,
      taken_before: mine.before,
    });
  };
  const ack = (id: string, body: { line_ids?: string[]; take_id?: string }) => {
    const found = left.find((h) => h.id === id);
    if (!found) return json(200, { ok: true });
    if (body.take_id && claims.get(id)?.id !== body.take_id) return json(409, {});
    const lines = found.lines.filter((l) => body.line_ids && !body.line_ids.includes(l.id));
    left = left.flatMap((h) => {
      if (h !== found) return [h];
      return lines.length > 0 ? [{ ...h, lines }] : [];
    });
    return json(200, { ok: true });
  };
  const server = {
    calls,
    claim,
    ack,
    left: () => left,
    set: (next: AeHold[]) => (left = next),
    /** What a picture's download waits for. */
    download: (): Promise<unknown> => Promise.resolve(),
  };
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    calls.push(url);
    if (url.includes("/content")) {
      return server
        .download()
        .then(() => new Response("png", { status: 200, headers: { "Content-Type": "image/png" } }));
    }
    if (url.startsWith("/v1/ae/held?")) return json(200, { held: left });
    const [, id, what] = /held\/([^/]+)\/(take|ack)$/.exec(url) ?? [];
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (what === "take") return claim(id!, body.take_id);
    if (lost > 0) {
      lost -= 1;
      return Promise.reject(new TypeError("offline"));
    }
    return ack(id!, body);
  });
  return server;
}

const hold = (id: string, lines: AeHold["lines"], state: AeHold["state"] = "returned"): AeHold => ({
  id,
  session_id: "s1",
  state,
  note: "Not started. Your words are back.",
  lines,
});

function Box({ typed }: { typed: string }) {
  const [value, setValue] = useState(typed);
  const [files, setFiles] = useState<File[]>([]);
  useVoiceLogInsert(value, setValue);
  return (
    <>
      <AeHeldMessages
        sessionId="s1"
        onInsert={(text, held) => {
          aeComposerInsert(text);
          setFiles((prev) => [...prev, ...held]);
        }}
      />
      <textarea aria-label="box" value={value} onChange={(e) => setValue(e.target.value)} />
      <output>{files.map((f) => f.type).join(",")}</output>
    </>
  );
}

const box = () => screen.getByLabelText("box") as HTMLTextAreaElement;

/** The page is closed and another opens: a reload, or a new tab with its own sessionStorage. */
function close(how: "reload" | "new tab") {
  cleanup();
  aeResetHeldMemory();
  if (how === "new tab") sessionStorage.clear();
}

function show(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

/** A download that outlasts the claim. */
const slow = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 70_000);
  });

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  sessionStorage.clear();
  aeResetHeldMemory();
  fetchMock.mockReset();
  toastMock.mockClear();
  copyMock.mockClear();
});
afterEach(() => {
  cleanup();
  show("visible");
  vi.useRealTimers();
});

describe("16: a returned message comes back to the box", () => {
  it("adds words and pictures to what is typed, then acknowledges", async () => {
    const server = serve([
      hold("h1", [line("a", "first", { file: "f1" }), line("b", "second")]),
      hold("h2", [line("c", "third")]),
    ]);
    render(<Box typed="typing" />);
    await waitFor(() => expect(server.left()).toEqual([]));
    expect(box().value).toBe("typing\n\nfirst\n\nsecond\n\nthird");
    expect(screen.getByText("image/png")).toBeTruthy();
  });

  it("survives a lost acknowledgement, also across a reload", async () => {
    const server = serve([hold("h1", [line("a", "only once")])], 1);
    render(<Box typed="" />);
    await waitFor(() => expect(box().value).toBe("only once"));
    await waitFor(() => expect(server.calls.filter((c) => c.endsWith("/ack"))).toHaveLength(1));
    expect(server.left()).toHaveLength(1);
    close("reload");
    render(<Box typed="only once" />);
    await waitFor(() => expect(server.left()).toEqual([]));
    expect(box().value).toBe("only once");
  });

  it("acknowledges under a new claim when the old one ran out", async () => {
    const server = serve([hold("h1", [line("a", "only once")])], 1);
    render(<Box typed="" />);
    await waitFor(() => expect(box().value).toBe("only once"));
    server.claim("h1", "t1");
    await wait(0);
    vi.setSystemTime(Date.now() + LEASE_MS + 1);
    await server.claim("h1"); // another device claims it, and goes away
    vi.setSystemTime(Date.now() + LEASE_MS + 1);
    await wait(10_000);
    expect(server.left()).toEqual([]);
    expect(box().value).toBe("only once");
  });

  it("brings a picture back after a reload, and the words only once", async () => {
    const server = serve([hold("h1", [line("a", "look", { file: "f1" })])], 1);
    render(<Box typed="" />);
    await waitFor(() => expect(server.calls.some((c) => c.endsWith("/ack"))).toBe(true));
    close("reload");
    render(<Box typed="look" />); // a draft keeps its words and drops its pictures
    await waitFor(() => expect(server.left()).toEqual([]));
    expect(box().value).toBe("look");
    expect(screen.getByText("image/png")).toBeTruthy();
  });

  it("gives a second tab the words when the first closed before its acknowledgement", async () => {
    const server = serve([hold("h1", [line("a", "keep me")])], 1);
    render(<Box typed="" />);
    await waitFor(() => expect(box().value).toBe("keep me"));
    await waitFor(() => expect(server.calls.filter((c) => c.endsWith("/ack"))).toHaveLength(1));
    close("new tab");
    render(<Box typed="" />);
    await wait(LEASE_MS + 15_000);
    expect(box().value).toBe("keep me");
    expect(server.left()).toEqual([]);
    expect(toastMock).toHaveBeenLastCalledWith(
      "Not started. Your words are back. They may already be in the box on another device or tab.",
    );
  });

  it("inserts nothing when its claim ran out during a slow download", async () => {
    const server = serve([hold("h1", [line("a", "once", { file: "f1" })])]);
    server.download = slow;
    render(<Box typed="" />);
    await wait(65_000);
    const other = await (await server.claim("h1")).json();
    expect(other.taken_before).toBe(true);
    await server.ack("h1", { line_ids: ["a"], take_id: other.take_id }); // it has the words
    await wait(30_000);
    expect(box().value).toBe("");
    expect(screen.queryByText("image/png")).toBeNull();
  });

  it("inserts once when a slow download outlasts the claim and nobody else came", async () => {
    const server = serve([hold("h1", [line("a", "once", { file: "f1" })])]);
    server.download = slow;
    render(<Box typed="" />);
    await wait(65_000);
    show("hidden"); // a change of focus must not start it over
    show("visible");
    await wait(30_000);
    expect(box().value).toBe("once");
    expect(server.left()).toEqual([]);
    expect(server.calls.filter((c) => c.includes("/content"))).toHaveLength(1);
  });

  it("keeps a line that may have arrived, picture and all, until it is dismissed", async () => {
    const server = serve([
      hold("h1", [line("a", "maybe there", { unsure: true, file: "f9" }), line("b", "surely not")]),
    ]);
    render(<Box typed="" />);
    await screen.findByText("May have arrived. Check the chat.");
    await waitFor(() => expect(box().value).toBe("surely not"));
    await wait(5_000);
    expect(server.left()[0]?.lines.map((l) => l.id)).toEqual(["a"]);
    close("new tab"); // a reload and a second device see the same
    localStorage.clear();
    render(<Box typed="" />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
    expect(copyMock).toHaveBeenCalledWith("maybe there");
    const picture = screen.getByRole("img", { name: "Picture" });
    expect(picture.getAttribute("src")).toContain("/v1/sessions/s1/resources/files/f9/content");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(server.left()).toEqual([]));
    expect(screen.queryByText("May have arrived. Check the chat.")).toBeNull();
    expect(box().value).toBe("");
  });

  it("offers no empty copy, and keeps the line when a dismissal fails", async () => {
    serve([hold("h1", [line("a", "", { unsure: true, file: "f9" })])], 1);
    render(<Box typed="" />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith("Could not dismiss it. Try again."));
    expect(screen.getByText("May have arrived. Check the chat.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("keeps looking through a ten minute release and a change of focus", async () => {
    const line1 = line("a", "back at last");
    const server = serve([hold("h1", [line1], "releasing")]);
    render(<Box typed="" />);
    await wait(120_000);
    show("hidden");
    await wait(60_000);
    show("visible");
    await wait(600_000);
    server.set([hold("h1", [line1])]);
    await wait(16_000);
    expect(box().value).toBe("back at last");
    expect(server.calls.filter((c) => c.includes("?")).length).toBeLessThan(80);
  });

  it("does not ask while nobody looks at the page", async () => {
    const server = serve([hold("h1", [line("a", "waits")], "held")]);
    render(<Box typed="" />);
    await wait(5_000);
    show("hidden");
    await wait(1_000);
    const asked = server.calls.length;
    await wait(60_000);
    expect(server.calls).toHaveLength(asked);
  });

  it("asks once where the server refuses, or keeps nothing", async () => {
    fetchMock.mockImplementation(() => json(404, {}));
    render(<Box typed="" />);
    await wait(40_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    close("new tab");
    const server = serve([]);
    render(<Box typed="" />);
    await wait(40_000);
    expect(server.calls).toHaveLength(1);
  });

  it("leaves a message alone that still waits, or that another device has", async () => {
    const server = serve([
      hold("h1", [line("a", "waits")], "held"),
      hold("h2", [line("b", "theirs")]),
    ]);
    await server.claim("h2");
    render(<Box typed="" />);
    await wait(50_000);
    expect(box().value).toBe("");
  });
});
