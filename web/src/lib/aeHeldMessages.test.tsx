// Number 16 of the held message tests (the other fifteen are the server's,
// packages/ae_omni_policies/tests/test_held_messages.py in omnigent-ae).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const copyMock = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/lib/clipboard", () => ({ copyText: copyMock }));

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

/** A server with these holds; `failAcks` acknowledgements are lost. */
function serve(holds: AeHold[], failAcks = 0) {
  const calls: string[] = [];
  let left = holds;
  let lost = failAcks;
  fetchMock.mockImplementation((url: string) => {
    calls.push(url);
    const json = (status: number, body: unknown) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url.includes("/content")) {
      return Promise.resolve(
        new Response("png", { status: 200, headers: { "Content-Type": "image/png" } }),
      );
    }
    if (url.startsWith("/v1/ae/held?")) return json(200, { held: left });
    const [, id, what] = /held\/([^/]+)\/(take|ack)$/.exec(url) ?? [];
    const hold = left.find((h) => h.id === id);
    if (what === "take") return hold ? json(200, { hold }) : json(404, {});
    if (lost > 0) {
      lost -= 1;
      return Promise.reject(new TypeError("offline"));
    }
    left = left.filter((h) => h.id !== id);
    return json(200, { ok: true });
  });
  return { calls, left: () => left };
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

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  aeResetHeldMemory();
  copyMock.mockClear();
});
afterEach(() => {
  cleanup();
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
    const first = render(<Box typed="" />);
    await waitFor(() => expect(box().value).toBe("only once"));
    await waitFor(() => expect(server.calls.filter((c) => c.endsWith("/ack"))).toHaveLength(1));
    expect(server.left()).toHaveLength(1);
    first.unmount();
    aeResetHeldMemory(); // the reload: only localStorage is left
    render(<Box typed="only once" />);
    await waitFor(() => expect(server.left()).toEqual([]));
    expect(box().value).toBe("only once");
    expect(server.calls.filter((c) => c.endsWith("/take"))).toHaveLength(1);
  });

  it("shows a line that may have arrived and never puts it in the box", async () => {
    const server = serve([
      hold("h1", [line("a", "maybe there", { unsure: true }), line("b", "surely not")]),
    ]);
    const first = render(<Box typed="" />);
    await screen.findByText("May have arrived. Check the chat.");
    expect(box().value).toBe("surely not");
    await waitFor(() => expect(server.left()).toEqual([]));
    // The server's copy is gone now, so a reload still shows it.
    first.unmount();
    aeResetHeldMemory();
    render(<Box typed="" />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
    expect(copyMock).toHaveBeenCalledWith("maybe there");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("May have arrived. Check the chat.")).toBeNull();
    expect(box().value).toBe("");
  });

  it("asks once where the server refuses", async () => {
    fetchMock.mockClear();
    fetchMock.mockImplementation(() => Promise.resolve(new Response("{}", { status: 404 })));
    render(<Box typed="" />);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves a message alone that still waits, or that another device took", async () => {
    const waiting = serve([hold("h1", [line("a", "waits")], "held")]);
    const first = render(<Box typed="" />);
    await waitFor(() => expect(waiting.calls).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(waiting.calls).toHaveLength(1); // no press, so no polling
    first.unmount();
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("?")
          ? new Response(JSON.stringify({ held: [hold("h2", [line("b", "theirs")])] }))
          : new Response("{}", { status: 409 }),
      ),
    );
    render(<Box typed="" />);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(box().value).toBe("");
  });
});
