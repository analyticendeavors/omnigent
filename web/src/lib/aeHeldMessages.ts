// Messages the server saved while the session limit asked, coming back to the message box
// (omnigent-ae, 2026-12-17). The server keeps a returned message until a device takes it, puts
// its words and pictures in the box and acknowledges it; the acknowledgement deletes the record.
// This browser remembers what it took, so a lost acknowledgement never inserts the words twice.
import { authenticatedFetch } from "@/lib/identity";

export interface AeHeldLine {
  id: string;
  unsure: boolean;
  event: { type: string; data: Record<string, unknown> };
}

export interface AeHold {
  id: string;
  session_id: string;
  state: "held" | "releasing" | "returned";
  note: string | null;
  lines: AeHeldLine[];
}

/** A line that may have reached the chat: shown with a Copy button, never put in the box. */
export interface AeUnsureLine {
  id: string;
  text: string;
}

interface Taken {
  session: string;
  at: number;
  acked: boolean;
  unsure: AeUnsureLine[];
}

export const AE_HOLD_CARD_PREFIX = "elicit_hold_";
const TAKEN_KEY = "ae-held-taken";
const KEEP_MS = 30 * 24 * 3600_000;
const JSON_HEADERS = { "Content-Type": "application/json" };

function readTaken(): Record<string, Taken> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TAKEN_KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, Taken>) : {};
  } catch {
    return {};
  }
}

// Storage can be full or blocked; this page still remembers for as long as it is open.
let memory: Record<string, Taken> | null = null;

function taken(): Record<string, Taken> {
  return { ...readTaken(), ...memory };
}

function writeTaken(next: Record<string, Taken>): void {
  const now = Date.now();
  memory = Object.fromEntries(
    Object.entries(next).filter(
      ([, t]) => (!t.acked || t.unsure.length > 0) && now - t.at < KEEP_MS,
    ),
  );
  try {
    localStorage.setItem(TAKEN_KEY, JSON.stringify(memory));
  } catch {
    // kept in `memory`
  }
}

/** Test seam: a fresh page (storage survives, memory does not). */
export function aeResetHeldMemory(): void {
  memory = null;
}

export function aeUnsureLines(sessionId: string): AeUnsureLine[] {
  return Object.values(taken())
    .filter((t) => t.session === sessionId)
    .flatMap((t) => t.unsure);
}

export function aeDismissUnsure(lineId: string): void {
  writeTaken(
    Object.fromEntries(
      Object.entries(taken()).map(([id, t]) => [
        id,
        { ...t, unsure: t.unsure.filter((line) => line.id !== lineId) },
      ]),
    ),
  );
}

const held = (path: string) => `/v1/ae/held${path}`;

export async function aeFetchHeld(sessionId: string): Promise<AeHold[]> {
  const res = await authenticatedFetch(held(`?session_id=${encodeURIComponent(sessionId)}`));
  // Not this reader's chat, or a server without the route: asking again would not help.
  if (res.status >= 400 && res.status < 500) return [];
  if (!res.ok) throw new Error(`Could not read the saved messages (${res.status})`);
  return ((await res.json()) as { held?: AeHold[] }).held ?? [];
}

const post = (holdId: string, what: "take" | "ack") =>
  authenticatedFetch(held(`/${encodeURIComponent(holdId)}/${what}`), {
    method: "POST",
    headers: JSON_HEADERS,
    body: "{}",
  });

interface Block {
  type?: string;
  text?: string;
  file_id?: string;
  filename?: string;
}

function blocksOf(line: AeHeldLine): Block[] {
  const { content } = line.event.data;
  if (typeof content === "string") return [{ text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

export function aeHeldText(line: AeHeldLine): string {
  if (line.event.type === "slash_command") {
    const { name, arguments: args } = line.event.data;
    return `/${String(name ?? "")} ${String(args ?? "")}`.trim();
  }
  return blocksOf(line)
    .map((b) => b.text ?? "")
    .filter(Boolean)
    .join("\n");
}

/** A picture or file of a saved line; null when the server no longer has it. */
async function readFile(sessionId: string, block: Block): Promise<File | null> {
  const res = await authenticatedFetch(
    `/v1/sessions/${encodeURIComponent(sessionId)}/resources/files/${encodeURIComponent(block.file_id ?? "")}/content`,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Could not read a saved picture (${res.status})`);
  const blob = await res.blob();
  const type = blob.type.split(";")[0] ?? "";
  return new File([blob], block.filename ?? `picture.${type.split("/")[1] || "png"}`, { type });
}

/** Tell the server every taken message landed; a failure stays for the next call. */
export async function aeAckTaken(): Promise<void> {
  for (const [id, entry] of Object.entries(taken())) {
    if (entry.acked) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- each one edits what the last one wrote
      const res = await post(id, "ack");
      const now = taken();
      if (res.ok && now[id]) writeTaken({ ...now, [id]: { ...now[id], acked: true } });
    } catch {
      // offline: the next poll, focus or chat open tries again
    }
  }
}

export interface AeHeldBox {
  /** Whether this chat's box is still the one on screen. */
  open: () => boolean;
  insert: (text: string, files: File[]) => void;
  /** Says why the words are back, and what could not come back with them. */
  say: (text: string) => void;
}

/** Put one returned message in the box. False: another device has it, or the box went away. */
export async function aeTakeHold(hold: AeHold, box: AeHeldBox): Promise<boolean> {
  if (taken()[hold.id]) return true; // inserted before; only the acknowledgement is owed
  const res = await post(hold.id, "take");
  if (!res.ok) return false;
  const { hold: mine } = (await res.json()) as { hold: AeHold };
  const back = mine.lines.filter((line) => !line.unsure);
  const wanted = back.flatMap(blocksOf).filter((b) => b.file_id);
  const files = await Promise.all(wanted.map((b) => readFile(mine.session_id, b)));
  if (!box.open() || taken()[mine.id]) return false;
  const unsure = mine.lines
    .filter((line) => line.unsure)
    .map((line) => ({ id: line.id, text: aeHeldText(line) }));
  writeTaken({
    ...taken(),
    [mine.id]: { session: mine.session_id, at: Date.now(), acked: false, unsure },
  });
  const got = files.filter((f): f is File => f !== null);
  const text = back.map(aeHeldText).filter(Boolean).join("\n\n");
  if (text || got.length > 0) box.insert(text, got);
  const missing = files.length - got.length;
  const why = [mine.note, missing > 0 ? "A picture could not be read back." : null];
  const said = why.filter(Boolean).join(" ");
  if (said) box.say(said);
  return true;
}
