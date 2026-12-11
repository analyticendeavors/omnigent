// A look card's Approve (omnigent-ae, 2026-12-11). The server binds the card to one pull request
// head when it files it ({repo, number, sha, title}, read from GitHub, never the chat's text);
// Approve records the owner's look for exactly that head and never merges.

import { authenticatedFetch } from "@/lib/identity";
import { aeGitModeErrorText } from "@/lib/aeGitMode";

export interface AeLookBinding {
  repo: string;
  number: number;
  sha: string;
  title: string | null;
}

/** The card's bound pull request, or null when the card carries none (or a malformed one). */
export function aeLookBinding(raw: unknown): AeLookBinding | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const { repo, number, sha, title } = body;
  if (typeof repo !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return null;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null;
  if (typeof sha !== "string" || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return { repo, number, sha, title: typeof title === "string" && title.trim() ? title : null };
}

/** `owner/repo#123`. */
export const aeLookRef = (b: AeLookBinding) => `${b.repo}#${b.number}`;

/** The head as GitHub shows it short. */
export const aeLookShortSha = (b: AeLookBinding) => b.sha.slice(0, 7);

/** `POST /v1/ae/cards/{id}/approve-look` with the browser's cookie. Throws the server's sentence. */
export async function approveAeLook(cardId: string): Promise<void> {
  let res: Response;
  try {
    res = await authenticatedFetch(`/v1/ae/cards/${encodeURIComponent(cardId)}/approve-look`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    throw new Error("Could not reach the server, so nothing was approved. Try again.");
  }
  if (!res.ok) {
    const text = await aeGitModeErrorText(res, "change");
    throw new Error(
      text.startsWith("Changing the Git mode failed")
        ? `Approve failed (${res.status}). Reload the page and try again.`
        : text,
    );
  }
}
