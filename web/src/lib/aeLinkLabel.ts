// Web links inside a waiting card's plain words. The card's text is not markdown, so a link in it
// used to be dead text; it is split out here and named by the page it opens.

import { sessionLinkRoute } from "@/lib/aeSessionLinks";
import { aeStripFormatChars } from "@/lib/aeWaitingActions";

export type AeTextPart = { text: string } | { href: string; label: string };

// `[words](url)`, or a bare address up to the next space, quote or angle bracket. An address is
// http(s), or another chat's own `/c/<id>` path.
const LINK =
  /\[([^[\]\n]+)\]\(((?:https?:\/\/|\/c\/)(?:[^\s()<>]|\([^\s()<>]*\))+)\)|(?:https?:\/\/|(?<![\w/.:-])\/c\/(?=[0-9a-f]{32}))[^\s<>"`“”«»…]+/gi;
// First path steps on github.com that are GitHub's own pages, not an owner's name.
const GITHUB_PAGES = new Set(
  "apps codespaces enterprises login marketplace notifications organizations orgs search settings sponsors topics users".split(
    " ",
  ),
);
const SITE_MAX = 40;
const PAGE_MAX = 40;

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

/** The host with its end always in view: `github.com.evil.example` never reads as github.com. */
function siteName(url: URL): string {
  const site = url.host.replace(/^www\./, "");
  return site.length > SITE_MAX ? `…${site.slice(1 - SITE_MAX)}` : site;
}

/** The full address for the hover, without a user name that could pass for the site. */
export function aeLinkTitle(href: string): string {
  try {
    const url = new URL(href);
    url.username = "";
    url.password = "";
    return url.href;
  } catch {
    return href;
  }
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
  let site = siteName(url);
  let page: string;
  if (site === "github.com" && steps.length > 1 && !GITHUB_PAGES.has(steps[0].toLowerCase())) {
    site = steps[1];
    page = githubPage(steps.slice(2));
  } else {
    // A one-page app keeps its page in the hash (`admin.microsoft.com/#/users`).
    const hash = url.hash.startsWith("#/") ? url.hash.slice(2).split(/[/?]/).filter(Boolean) : [];
    page = decoded(hash.at(-1) ?? "") || (steps.at(-1) ?? "");
  }
  if (page.length > PAGE_MAX) page = `${page.slice(0, PAGE_MAX - 1)}…`;
  return page ? `${site} - ${page}` : site;
}

/** A bare address without the sentence's own punctuation after it. */
function trimmed(address: string): string {
  let end = address.length;
  for (; end > 0; end -= 1) {
    const last = address[end - 1];
    if (/[.,;:!?'’*}]/.test(last)) continue;
    // A closing bracket belongs to the address only when it opened there.
    const inside = address.slice(0, end);
    const open = last === ")" ? "(" : last === "]" ? "[" : null;
    if (open && inside.split(last).length > inside.split(open).length) continue;
    break;
  }
  return address.slice(0, end);
}

/** `text` cut into plain words and links, in order; the words between links are kept as written. */
export function aeLinkParts(text: string): AeTextPart[] {
  const parts: AeTextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(LINK)) {
    const named = match[1]?.trim();
    const href = match[2] ?? trimmed(match[0]);
    // A chat's address stays whole: the session anchor puts the chat's title in its place.
    const chat = sessionLinkRoute(href) !== null;
    const label = chat ? href : aeLinkLabel(href);
    if (!label) continue;
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    // The card's own words never stand alone: they could name a site the link does not open.
    const words = named && !/^https?:/i.test(named) ? named : null;
    parts.push({
      href,
      label: words === null ? label : chat ? words : `${words} (${siteName(new URL(href))})`,
    });
    from = match.index + (match[2] ? match[0].length : href.length);
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
