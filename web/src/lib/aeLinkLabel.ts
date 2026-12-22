// Web links inside a waiting card's plain words. The card's text is not markdown, so a link in it
// used to be dead text; it is split out here and named by the page it opens.

import { sessionLinkRoute } from "@/lib/aeSessionLinks";
import { aeStripFormatChars } from "@/lib/aeWaitingActions";

export type AeTextPart = { text: string } | { href: string; label: string };

// `[words](url)`, or a bare http(s) address up to the next space, quote or angle bracket.
const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()<>]+)\)|https?:\/\/[^\s<>"`]+/gi;
// First path steps on github.com that are GitHub's own pages, not an owner's name.
const GITHUB_PAGES = new Set(
  "apps codespaces enterprises login marketplace notifications organizations orgs search settings sponsors topics users".split(
    " ",
  ),
);
const LABEL_MAX = 60;

function decoded(step: string): string {
  try {
    return aeStripFormatChars(decodeURIComponent(step));
  } catch {
    return step;
  }
}

/** What a page in a repository is called; "" for the repository's own front page. */
function githubPage(steps: string[]): string {
  const [area, id] = steps;
  const last = steps.at(-1) ?? "";
  if (area === "pull" && id) return steps[2] ? `PR ${id} ${steps[2]}` : `PR ${id}`;
  if (area === "issues" && id) return `issue ${id}`;
  if (area === "commit" && id) return `commit ${id.slice(0, 7)}`;
  if (area === "actions" && id === "runs" && steps[2]) return `run ${steps[2]}`;
  if (area === "releases" && id === "tag" && steps[2]) return `release ${last}`;
  return last;
}

/**
 * The words for a link: "repo - page" on github.com ("widgets - release.yml"), "site - page"
 * anywhere else, so a link off GitHub always names the site it opens. Null when not a web link.
 */
export function aeLinkLabel(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const steps = url.pathname.split("/").filter(Boolean).map(decoded);
  let site = url.host.replace(/^www\./, "");
  let page: string;
  if (site === "github.com" && steps.length > 1 && !GITHUB_PAGES.has(steps[0].toLowerCase())) {
    site = steps[1];
    page = githubPage(steps.slice(2));
  } else {
    // A one-page app keeps its page in the hash (`admin.microsoft.com/#/users`).
    const hash = url.hash.startsWith("#/") ? url.hash.slice(2).split(/[/?]/).filter(Boolean) : [];
    page = decoded(hash.at(-1) ?? "") || (steps.at(-1) ?? "");
  }
  const label = page ? `${site} - ${page}` : site;
  return label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
}

/** A bare address without the sentence's own punctuation after it. */
function trimmed(address: string): string {
  let end = address.length;
  for (; end > 0; end -= 1) {
    const last = address[end - 1];
    if (/[.,;:!?'*\]}]/.test(last)) continue;
    // A closing bracket belongs to the address only when it opened there.
    const inside = address.slice(0, end);
    if (last === ")" && inside.split(")").length > inside.split("(").length) continue;
    break;
  }
  return address.slice(0, end);
}

/** `text` cut into plain words and links, in order; joined back it reads as written. */
export function aeLinkParts(text: string): AeTextPart[] {
  const parts: AeTextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(LINK)) {
    const named = match[1]?.trim();
    const href = match[2] ?? trimmed(match[0]);
    // A chat's address stays whole: the session anchor puts the chat's title in its place.
    const label = sessionLinkRoute(href) ? href : aeLinkLabel(href);
    if (!label) continue;
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    // Link words that are themselves an address get the page's name too.
    parts.push({ href, label: named && !/^https?:/i.test(named) ? named : label });
    from = match.index + (match[2] ? match[0].length : href.length);
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
