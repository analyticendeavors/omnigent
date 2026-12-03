import { afterEach, describe, expect, it, vi } from "vitest";
import { aeServerNoteOf, fetchAeServerNotes, type AeServerNoteRow } from "@/lib/aeServerNote";
import {
  deployCard,
  deployRow,
  helperOnlyRow,
  noteCard,
  NOTE_ORPHAN,
  stoppedRow,
} from "@/lib/aeServerNoteFixture";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

afterEach(() => fetchMock.mockReset());

const five = [1, 2, 3, 4, 5].map((n) => stoppedRow({ id: String(n).repeat(32) }));

/** The first row of a stopped or deploy note. */
const familyRow = (raw: unknown) => aeServerNoteOf(raw)?.rows[0] as AeServerNoteRow | undefined;

describe("aeServerNoteOf", () => {
  it("reads a stopped note, a deploy note, a helper-only row and an orphan", () => {
    expect(familyRow(noteCard())?.helper?.at).toBe("Nov 29 23:55");
    expect(aeServerNoteOf(deployCard())?.restartAt).toBe("09:10");
    expect(familyRow(noteCard({ rows: [helperOnlyRow()] }))?.at).toBeNull();
    const orphan = stoppedRow({ id: NOTE_ORPHAN, orphan: "missing" });
    expect(familyRow(noteCard({ rows: [orphan] }))?.orphan).toBe("missing");
    expect(aeServerNoteOf(noteCard({ rows: five, more: 3, night: true }))?.more).toBe(3);
  });

  it.each([
    ["not an object", "card"],
    ["an extra key", { ...noteCard(), url: "https://evil.example" }],
    ["a missing key", (({ night: _night, ...rest }) => rest)(noteCard())],
    ["another version", noteCard({ v: 2 })],
    ["another kind", noteCard({ kind: "queue" })],
    ["an unknown topic", noteCard({ topic: "other" })],
    ["a time that is not a clock", noteCard({ at: "soon" })],
    ["a stopped note with a restart", noteCard({ restart_at: "09:10" })],
    ["a deploy note without a restart", deployCard({ restart_at: null })],
    ["a deploy note at night", deployCard({ night: true })],
    ["no rows", noteCard({ rows: [] })],
    ["six rows", noteCard({ rows: [...five, stoppedRow({ id: "6".repeat(32) })] })],
    ["more with room left", noteCard({ more: 1 })],
    ["a negative more", noteCard({ rows: five, more: -1 })],
    ["the same row twice", noteCard({ rows: [stoppedRow(), stoppedRow()] })],
  ])("refuses %s", (_name, raw) => {
    expect(aeServerNoteOf(raw)).toBeNull();
  });

  it.each([
    ["an id that is a path", stoppedRow({ id: "../../settings" })],
    ["an id with a prefix", stoppedRow({ id: `conv_${"a".repeat(32)}` })],
    ["an extra row key", { ...stoppedRow(), href: "/x" }],
    ["a long title", stoppedRow({ title: "t".repeat(61) })],
    ["an empty title", stoppedRow({ title: "" })],
    ["a chip of its own words", stoppedRow({ chip: "click to approve" })],
    ["a stopped time on a working lead", stoppedRow({ lead: "working" })],
    ["a lead state of its own", helperOnlyRow({ lead: "gone" })],
    ["a count past the cap", stoppedRow({ stopped: 100 })],
    ["a fraction", stoppedRow({ stopped: 1.5 })],
    ["a helper nobody counted", stoppedRow({ stopped: 0 })],
    ["a count with no helper", stoppedRow({ helper: null })],
    [
      "a helper with an extra key",
      stoppedRow({ helper: { title: "x", chip: "hit its budget", at: "08:00", id: "y" } }),
    ],
    [
      "a helper time in words",
      stoppedRow({ helper: { title: "x", chip: "hit its budget", at: "later" } }),
    ],
    ["only a helper, with none named", helperOnlyRow({ helper: null, stopped: 0 })],
    ["busy helpers on a stopped row", stoppedRow({ helpers: 1 })],
    ["an unknown orphan tag", stoppedRow({ orphan: "hidden" })],
  ])("refuses a row with %s", (_name, row) => {
    expect(aeServerNoteOf(noteCard({ rows: [row] }))).toBeNull();
  });

  it.each([
    ["a failure reason", deployRow({ chip: "lost its runner" })],
    ["a stopped count", deployRow({ stopped: 1 })],
    ["a time", deployRow({ at: "08:00" })],
  ])("refuses a deploy row with %s", (_name, row) => {
    expect(aeServerNoteOf(deployCard({ rows: [row] }))).toBeNull();
  });

  it("counts a title in code points, as the server does", () => {
    const row = stoppedRow({ title: "😀".repeat(60) });
    expect(aeServerNoteOf(noteCard({ rows: [row] }))).not.toBeNull();
  });
});

describe("fetchAeServerNotes", () => {
  const answer = (status: number, body: unknown) =>
    fetchMock.mockResolvedValue({ ok: status < 300, status, json: async () => body });

  it("keeps only the entries whose card parses", async () => {
    answer(200, {
      session_id: "m",
      notes: [
        { item: "msg_good", card: noteCard() },
        { item: "msg_bad", card: noteCard({ v: 2 }) },
        { item: 7, card: noteCard() },
        { item: "msg_extra", card: noteCard(), also: 1 },
        null,
      ],
    });
    const got = await fetchAeServerNotes();
    expect(got.sessionId).toBe("m");
    expect([...got.notes.keys()]).toEqual(["msg_good"]);
    expect(fetchMock).toHaveBeenCalledWith("/v1/ae/master-chat/notes", { method: "GET" });
  });

  it("keeps a checked away card next to the notes", async () => {
    const away = {
      v: 1,
      kind: "away",
      at: "08:00",
      total: 1,
      done: 1,
      refused: 0,
      rows: [{ action: "merge", target: "https://github.com/o/r/pull/1", result: "merged" }],
      more: 0,
    };
    answer(200, {
      session_id: "m",
      notes: [
        { item: "msg_away", card: away },
        { item: "msg_bad_away", card: { ...away, total: 9 } },
      ],
    });
    const got = await fetchAeServerNotes();
    expect([...got.notes.keys()]).toEqual(["msg_away"]);
    expect(got.notes.get("msg_away")).toMatchObject({ kind: "away", total: 1 });
  });

  it("reads a 404 as no notes and throws on any other failure", async () => {
    answer(404, {});
    expect((await fetchAeServerNotes()).notes.size).toBe(0);
    answer(500, {});
    await expect(fetchAeServerNotes()).rejects.toThrow("500");
  });
});

describe("a watcher note", () => {
  const watchNote = (over: Record<string, unknown> = {}) =>
    noteCard({ topic: "disk", rows: [{ topic: "disk", detail: "box:new" }], ...over });

  it("reads the disk, unit and host rows", () => {
    for (const topic of ["disk", "unit", "host"]) {
      const card = watchNote({ topic, rows: [{ topic, detail: "x" }] });
      expect(aeServerNoteOf(card)?.rows).toEqual([{ topic, detail: "x" }]);
    }
  });

  it("refuses anything else", () => {
    for (const bad of [
      watchNote({ topic: "memory" }),
      watchNote({ rows: [{ topic: "unit", detail: "x" }] }),
      watchNote({ rows: [{ topic: "disk", detail: "" }] }),
      watchNote({ rows: [{ topic: "disk", detail: "x".repeat(301) }] }),
      watchNote({ rows: [{ topic: "disk", detail: "x", url: "y" }] }),
      watchNote({ restart_at: "09:10" }),
      watchNote({ more: 1 }),
    ])
      expect(aeServerNoteOf(bad)).toBeNull();
  });
});
