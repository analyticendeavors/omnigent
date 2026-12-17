// Messages the server saved while the session limit asked, coming back to the message box
// (omnigent-ae, 2026-12-17). The server owns the record. A page claims a returned message, reads
// its pictures, renews the claim, and only then puts the words in the box and acknowledges them,
// which deletes the server's copy. A page whose claim ran out meanwhile inserts nothing.
//
// The one thing kept here is "these words are in this tab's box, the acknowledgement is owed". It
// lives in sessionStorage because the draft does: another tab must not take it for its own, or it
// would delete words that went away with the tab that had them.
import { sessionFileContentPath } from "@/lib/aeRailSentFiles";
import { authenticatedFetch } from "@/lib/identity";

export interface AeHeldLine {
  id: string;
  /** The id its sender gave it. The real message carries it too, or its receipt does. */
  stable_id?: string;
  /** Epoch seconds. */
  saved_at?: number;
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

/** A line that may have reached the chat: the server keeps it until the person dismisses it. */
export interface AeUnsureLine {
  id: string;
  holdId: string;
  text: string;
  files: { id: string; name: string; image: boolean }[];
}

interface Claim {
  hold: AeHold;
  take_id: string;
  taken_before: boolean;
}

interface Owed {
  take_id: string;
  line_ids: string[];
}

export const AE_HOLD_CARD_PREFIX = "elicit_hold_";
const OWED_KEY = "ae-held-owed";
const TAKEN_BEFORE = "They may already be in the box on another device or tab.";

// What this tab inserted and has not acknowledged; read once, as the draft is.
let owedHere: Record<string, Owed> | null = null;
// Holds this page inserted itself. A reload keeps a draft's words and drops its pictures.
const insertedHere = new Set<string>();
// Claims not used yet, so leaving the chat and coming back does not wait out the lease.
const claims = new Map<string, string>();

function owed(): Record<string, Owed> {
  if (owedHere) return owedHere;
  owedHere = {};
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(OWED_KEY) ?? "{}");
    if (raw && typeof raw === "object") owedHere = raw as Record<string, Owed>;
  } catch {
    // blocked or damaged: nothing is known to be owed
  }
  return owedHere;
}

function setOwed(holdId: string, entry: Owed | null): void {
  const { [holdId]: _, ...rest } = owed();
  owedHere = entry ? { ...rest, [holdId]: entry } : rest;
  try {
    sessionStorage.setItem(OWED_KEY, JSON.stringify(owedHere));
  } catch {
    // full or blocked: this page still remembers for as long as it is open
  }
}

/** Test seam: a fresh page (sessionStorage survives, memory does not). */
export function aeResetHeldMemory(): void {
  owedHere = null;
  insertedHere.clear();
  claims.clear();
}

const held = (path: string) => `/v1/ae/held${path}`;

/** This reader's saved messages, and which of the stable ids in `sent` have gone in since. */
export async function aeFetchHeld(
  sessionId: string,
  sent: string[] = [],
): Promise<{ holds: AeHold[]; delivered: string[] }> {
  const query = new URLSearchParams({ session_id: sessionId });
  for (const id of sent) query.append("sent", id);
  const res = await authenticatedFetch(held(`?${query}`));
  // Not this reader's chat, or a server without the route: asking again would not help.
  if (res.status >= 400 && res.status < 500) return { holds: [], delivered: [] };
  if (!res.ok) throw new Error(`Could not read the saved messages (${res.status})`);
  const answer = (await res.json()) as { held?: AeHold[]; delivered?: string[] };
  return { holds: answer.held ?? [], delivered: answer.delivered ?? [] };
}

const post = (holdId: string, what: "take" | "ack", body: object) =>
  authenticatedFetch(held(`/${encodeURIComponent(holdId)}/${what}`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** Claim a returned message, or renew `takeId`. Null: it is gone, or another device has it. */
async function claim(holdId: string, takeId?: string): Promise<Claim | null> {
  const res = await post(holdId, "take", takeId ? { take_id: takeId } : {});
  if (res.status === 404 || res.status === 409) return null;
  if (!res.ok) throw new Error(`Could not take the saved message (${res.status})`);
  return (await res.json()) as Claim;
}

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
  const res = await authenticatedFetch(sessionFileContentPath(sessionId, block.file_id ?? ""));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Could not read a saved picture (${res.status})`);
  const blob = await res.blob();
  const type = blob.type.split(";")[0] ?? "";
  return new File([blob], block.filename ?? `picture.${type.split("/")[1] || "png"}`, { type });
}

/** The lines of these holds that may have arrived: shown, never put in the box. */
export function aeUnsureLines(holds: AeHold[]): AeUnsureLine[] {
  return holds.flatMap((hold) =>
    hold.lines
      .filter((line) => line.unsure)
      .map((line) => ({
        id: line.id,
        holdId: hold.id,
        text: aeHeldText(line),
        files: blocksOf(line).flatMap((b) =>
          b.file_id
            ? [
                {
                  id: b.file_id,
                  name: b.filename ?? (b.type === "input_image" ? "Picture" : "File"),
                  image: b.type === "input_image",
                },
              ]
            : [],
        ),
      })),
  );
}

/** The person has seen this line: delete the server's copy. Throws when that did not work. */
export async function aeDismissUnsure(line: AeUnsureLine): Promise<void> {
  const res = await post(line.holdId, "ack", { line_ids: [line.id] });
  if (!res.ok) throw new Error(`Could not dismiss the message (${res.status})`);
}

/** Acknowledge what this tab inserted; a failure stays for the next call. */
export async function aeAckOwed(): Promise<void> {
  for (const [id, entry] of Object.entries(owed())) {
    try {
      /* oxlint-disable no-await-in-loop -- each one edits what the last one wrote */
      const res = await post(id, "ack", entry);
      if (res.ok) {
        setOwed(id, null);
      } else if (res.status === 409) {
        // The claim ran out before the acknowledgement arrived. The words are in this box, so
        // a new claim only serves to acknowledge them, at the next call.
        const again = await claim(id);
        if (again) setOwed(id, { ...entry, take_id: again.take_id });
      }
      /* oxlint-enable no-await-in-loop */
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

/** Put one returned message in the box, unless another device has it or the box went away. */
export async function aeTakeHold(hold: AeHold, box: AeHeldBox): Promise<void> {
  const plain = hold.lines.filter((line) => !line.unsure);
  const wanted = plain.flatMap(blocksOf).filter((b) => b.file_id);
  const due = owed()[hold.id];
  // Inserted before; only the acknowledgement is owed. After a reload the draft has its words
  // but not its pictures, so those are read again.
  if (plain.length === 0 || (due && (insertedHere.has(hold.id) || wanted.length === 0))) return;
  const known = claims.get(hold.id) ?? due?.take_id;
  const mine = (known && (await claim(hold.id, known))) || (await claim(hold.id));
  if (!mine) return;
  claims.set(hold.id, mine.take_id);
  const files = await Promise.all(wanted.map((b) => readFile(hold.session_id, b)));
  const renewed = await claim(hold.id, mine.take_id);
  if (!renewed) claims.delete(hold.id);
  if (!renewed || !box.open()) return;
  // Nothing may wait between here and the insert: the words and the note of them go together.
  claims.delete(hold.id);
  setOwed(hold.id, { take_id: mine.take_id, line_ids: plain.map((line) => line.id) });
  insertedHere.add(hold.id);
  const got = files.filter((f): f is File => f !== null);
  const text = due ? "" : plain.map(aeHeldText).filter(Boolean).join("\n\n");
  if (text || got.length > 0) box.insert(text, got);
  const why = [
    due ? null : hold.note,
    !due && mine.taken_before ? TAKEN_BEFORE : null,
    got.length < files.length ? "A picture could not be read back." : null,
  ];
  const said = why.filter(Boolean).join(" ");
  if (said) box.say(said);
}
