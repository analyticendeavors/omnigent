// Signing in a server added on a host (not a claude.ai connector), from the UI.
// The host runs `claude mcp login --no-browser`; these calls drive it.

import { authenticatedFetch } from "@/lib/identity";
import { ApiError } from "@/lib/sessionsApi";

export type AeBoxSignInStatus =
  | "started"
  | "connected"
  | "cancelled"
  | "not_eligible"
  | "unavailable"
  | "failed"
  | "mismatch"
  | "invalid"
  | "denied"
  | "expired"
  | "busy";

export interface AeBoxSignInReply {
  status: AeBoxSignInStatus;
  run_id?: string | null;
  link?: string | null;
  expires_in?: number | null;
}

interface Step {
  start: { name: string };
  finish: { run_id: string; address: string };
  cancel: { run_id: string };
}

/** One step of a sign-in. The pasted address goes in the JSON body, never the URL. */
export async function aeBoxSignIn<K extends keyof Step>(
  hostId: string,
  step: K,
  body: Step[K],
): Promise<AeBoxSignInReply> {
  const path = step === "start" ? "" : `/${step}`;
  const response = await authenticatedFetch(
    `/v1/hosts/${encodeURIComponent(hostId)}/claude-connectors/sign-in${path}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!response.ok)
    throw new ApiError(`${response.status} ${response.statusText}`, response.status, null);
  return (await response.json()) as AeBoxSignInReply;
}

/**
 * The hostname of a sign-in link that is safe to open, or `null`.
 * The host checks this too; a server's authorize link is remote data.
 */
export function aeSignInLinkHost(link: string | null | undefined): string | null {
  // Printable ASCII only: no spaces, controls or look-alike characters.
  if (!link || !/^[\x21-\x7e]+$/.test(link)) return null;
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return null;
    return url.hostname;
  } catch {
    return null;
  }
}
