// GitHub links an extension may open without the host handing them out first.
// omnigent-ae patch P25 (2026-09-27).
//
// Extension pages run in an iframe with `sandbox="allow-scripts"`
// (`ExtensionViewHost.tsx`), so they cannot open a window themselves; they ask
// the host through `navigation.openExternal`, which upstream allows only for a
// URL the host already handed to that extension (`sessions.pullRequest` hands
// out one per session). The AE Dashboard lists pull requests the AE routes
// read from GitHub, not from that call, so its cards could only offer "Copy
// link", and the owner works from an iPhone where copy and paste into Safari is the
// slowest step of a merge. This admits one more kind of URL: a pull request or
// issue page on github.com, written exactly the way GitHub's API returns it.
//
// Why this is safe to open for any extension holding the navigation
// permission: the host opens it in a new browsing context with no opener
// (`noopener,noreferrer` until P27, which clears `opener` itself so a blocked
// tab can be told apart; see `aeOpenExternalWindow`), the scheme is https, the host is exactly github.com (no userinfo,
// no port, so no lookalike authority), the path has a fixed shape with no
// encoded characters, and there is no query string, so the link cannot carry
// parameters to a GitHub endpoint. The worst an extension can do with it is
// open a GitHub pull request or issue page in a new tab.
//
// Dependabot alert pages (2026-11-16): the Admin Center's "Alerts to fix" row
// offers "Open on GitHub" for a repository's alert list, and for one alert, which
// were refused ("URL was not provided by the host"). Two more shapes are admitted
// inside the same pattern, `/security/dependabot` and `/security/dependabot/<n>`,
// lower case, with the same owner and repo rules, no query and the same optional
// fragment. Nothing else under `/security/` is (not `/security`, not advisories).
// The worst an extension can do with them is open a Dependabot page in a new tab.
//
// Actions run pages (2027-01-01): the Videos checks link a failed job to its run, which
// was refused. One more shape is admitted, `/actions/runs/<digits>` in a repository of
// analyticendeavors only, lower case, with no query, fragment, attempt or job behind it.

import { ExtensionHostServiceError } from "@/extensions/services/errors";
import { isNativeShell } from "@/lib/nativeBridge";

const OWNER_OR_REPO = "[A-Za-z0-9._-]{1,100}";
const NUMBER = "[1-9][0-9]{0,9}";
const FRAGMENT = "(?:#[A-Za-z0-9._~-]{1,256})?";

const GITHUB_LINK = new RegExp(
  `^https://github\\.com/(${OWNER_OR_REPO})/(${OWNER_OR_REPO})/` +
    `(?:pull/${NUMBER}(?:/(?:files|commits|checks))?|issues/${NUMBER}` +
    `|security/dependabot(?:/${NUMBER})?)${FRAGMENT}$`,
);

const GITHUB_RUN_LINK = new RegExp(
  `^https://github\\.com/(analyticendeavors)/(${OWNER_OR_REPO})/actions/runs/[0-9]{1,20}$`,
);

/**
 * True for `https://github.com/<owner>/<repo>/pull/<n>` (optionally followed by
 * `/files`, `/commits` or `/checks`), `https://github.com/<owner>/<repo>/issues/<n>`,
 * `https://github.com/<owner>/<repo>/security/dependabot` and
 * `https://github.com/<owner>/<repo>/security/dependabot/<n>`, each with an
 * optional `#fragment`, for `https://github.com/analyticendeavors/<repo>/actions/runs/<digits>`
 * without one, and nothing else (no other page under `/security/` or `/actions/`).
 */
export function isAeGithubLinkUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const match = GITHUB_LINK.exec(url) ?? GITHUB_RUN_LINK.exec(url);
  if (!match) return false;
  // A segment of dots is a path step, not a name ("/a/../pull/1").
  if (/^\.+$/.test(match[1]) || /^\.+$/.test(match[2])) return false;
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// Fabric Admin links (omnigent-ae patch, 2026-10-16). The AE Fabric Admin
// extension page offers "Open in Azure" and "Open in Fabric" for a capacity and
// asks the host to open them, which the allowlist above refused. Exactly two
// shapes are admitted, both https, with no userinfo, port, query or extra path:
// one capacity's overview blade on portal.azure.com (the fragment names the
// resource, so the guid is strict and the resource group and capacity name
// are limited to Azure's name characters), and Fabric's capacity settings page.
const GUID = "[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}";
const AZURE_CAPACITY_LINK = new RegExp(
  `^https://portal\\.azure\\.com/#resource/subscriptions/${GUID}` +
    "/resourceGroups/[A-Za-z0-9._()-]{1,90}" +
    "/providers/Microsoft\\.Fabric/capacities/[A-Za-z0-9-]{1,63}/overview$",
);
const FABRIC_CAPACITIES_LINK = "https://app.fabric.microsoft.com/admin-portal/capacities";

/**
 * True for one Fabric capacity's Azure portal overview link
 * (`https://portal.azure.com/#resource/subscriptions/<guid>/resourceGroups/<rg>/providers/Microsoft.Fabric/capacities/<name>/overview`)
 * and for `https://app.fabric.microsoft.com/admin-portal/capacities`, and nothing else.
 */
export function isAeFabricAdminLinkUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  if (url === FABRIC_CAPACITIES_LINK) return true;
  if (!AZURE_CAPACITY_LINK.test(url)) return false;
  // A segment of dots is a path step, not a name.
  if (/\/resourceGroups\/\.+\//.test(url)) return false;
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// Databricks links (omnigent-ae patch, 2026-10-19). The Admin Center's
// Databricks section offers "Open in Databricks" for the workspace and for each
// SQL warehouse, which the allowlists above refused, so the page fell back to
// Copy. Exactly two shapes are admitted on any one-label workspace host under
// cloud.databricks.com (Databricks on AWS), both https, with no userinfo, port,
// query or fragment: the workspace's root, with or without its trailing slash
// (the server sends it without), and one warehouse's page, whose id is 16
// lowercase hex characters. A punycode label (xn--) is refused, so a lookalike
// workspace name cannot show in the address bar as Unicode.
const DATABRICKS_WORKSPACE =
  "https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.cloud\\.databricks\\.com";
const DATABRICKS_LINK = new RegExp(`^${DATABRICKS_WORKSPACE}(?:/|/sql/warehouses/[0-9a-f]{16})?$`);

/**
 * True for `https://<workspace>.cloud.databricks.com` (with or without a
 * trailing slash) and `https://<workspace>.cloud.databricks.com/sql/warehouses/<id>`,
 * and nothing else.
 */
export function isAeDatabricksLinkUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  if (!DATABRICKS_LINK.test(url) || url.startsWith("https://xn--")) return false;
  // The browser must read the string as the same URL, character for character
  // (the bare workspace root reads back with its slash).
  try {
    const href = new URL(url).href;
    return href === url || href === `${url}/`;
  } catch {
    return false;
  }
}

// Azure cost link (omnigent-ae patch, 2026-10-22). The Admin Center's Azure
// spend card offers "Open Cost Management" for the full cost analysis in the
// Azure portal, which the allowlists above refused. Exactly one URL is
// admitted, compared as a whole string: it names no subscription, so the link
// reveals nothing and the portal asks the signed-in user which scope to show.
const AZURE_COST_LINK =
  "https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/costanalysis";

/** True for the Azure portal's cost analysis page, `AZURE_COST_LINK`, and nothing else. */
export function isAeAzureCostLinkUrl(url: unknown): url is string {
  return url === AZURE_COST_LINK;
}

// Social card links (omnigent-ae patch, 2026-11-06). The Admin Center's Social
// card offers "Open LinkedIn" and "Open YouTube posts" for the next post, which
// the allowlists above refused, so the page could only say "paste it yourself".
// Exactly two shapes are admitted, both https on a fixed host with no userinfo
// or port. First, LinkedIn's share box, `https://www.linkedin.com/feed/?shareActive=true`,
// optionally followed by `&text=<percent-encoded text>`: `text` is the only
// parameter allowed, it must be percent-encoded the way `encodeURIComponent`
// writes it (with the apostrophe written as %27), and it must decode to valid text of at
// most 3,000 characters. The link only pre-fills the composer; nothing is posted until the signed-in person
// presses Post. On an iPhone a clipboard write can fail after the host round
// trip, so the pre-filled text is the path that works there. Second, one
// YouTube channel's Posts tab, `https://www.youtube.com/channel/UC<22 characters>/posts`,
// which is a page view and carries nothing. A fragment, a second parameter or
// any other path is refused in both.
const LINKEDIN_SHARE_BASE = "https://www.linkedin.com/feed/?shareActive=true";
const LINKEDIN_TEXT_MAX = 3000;
// What encodeURIComponent leaves alone, minus the apostrophe (the URL parser rewrites a bare
// one to %27, so it would fail the round trip below), plus upper-case %XX escapes.
const LINKEDIN_TEXT = /^(?:[A-Za-z0-9\-._~!*()]|%[0-9A-F]{2})+$/;
// 3,000 characters of UTF-8 are at most 12,000 bytes, 36,000 characters once escaped.
const LINKEDIN_URL_MAX = LINKEDIN_SHARE_BASE.length + "&text=".length + 36_000;

/**
 * True for `https://www.linkedin.com/feed/?shareActive=true`, with or without
 * `&text=<percent-encoded text of at most 3,000 characters>` after it, and
 * nothing else.
 */
export function isAeLinkedinShareUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > LINKEDIN_URL_MAX) return false;
  if (url !== LINKEDIN_SHARE_BASE) {
    const prefix = `${LINKEDIN_SHARE_BASE}&text=`;
    if (!url.startsWith(prefix)) return false;
    const encoded = url.slice(prefix.length);
    if (!LINKEDIN_TEXT.test(encoded)) return false;
    let text: string;
    try {
      text = decodeURIComponent(encoded);
    } catch {
      return false; // an escape that is not valid UTF-8
    }
    if ([...text].length > LINKEDIN_TEXT_MAX) return false;
  }
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// A channel's comments in Studio (omnigent-ae patch, 2027-01-01): the Videos checks link
// "held" comments there, which was refused. Exactly `/channel/<channel id>/comments` on
// `studio.youtube.com`, as strict as the Posts page. A page view that carries nothing.
const YOUTUBE_CHANNEL_LINK =
  /^https:\/\/(?:www\.youtube\.com\/channel\/UC[A-Za-z0-9_-]{22}\/posts|studio\.youtube\.com\/channel\/UC[A-Za-z0-9_-]{22}\/comments)$/;

/**
 * True for `https://www.youtube.com/channel/UC<22 characters>/posts` and
 * `https://studio.youtube.com/channel/UC<22 characters>/comments`, and nothing else.
 */
export function isAeYoutubePostsUrl(url: unknown): url is string {
  if (typeof url !== "string" || !YOUTUBE_CHANNEL_LINK.test(url)) return false;
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// Studio edit page of a Short (omnigent-ae patch, 2026-12-19). Owner rule: every
// link to a YouTube Short that the Admin Center shows opens its Studio edit page,
// which the allowlist below refused, so the link always fell back to the watch
// page. One shape is admitted, https on `studio.youtube.com` with no userinfo or
// port: `/video/<id>/edit` with an 11 character id (letters, digits, `_` and `-`).
// A query, a fragment, a trailing slash and any other Studio path (analytics,
// comments) are refused. A page view that carries nothing.
//
// Livestream video links (omnigent-ae patch, 2026-12-11). The Admin Center's
// livestream schedule offers "YouTube" for a booked stream, which the
// allowlists above refused, so the button could only fall back to "Copy link".
// Exactly three shapes are admitted, all https on a fixed host with no userinfo
// or port, each naming one video by its 11 character id (letters, digits, `_`
// and `-`): `https://www.youtube.com/watch?v=<id>`, `https://www.youtube.com/live/<id>`
// and `https://youtu.be/<id>`. A fragment, a trailing slash or any other path is
// refused, and so is every parameter (time, playlist, tracking) but the one
// below. Each is a page view and carries nothing.
//
// One comment on a video (2026-12-15): the Social card's YouTube comments link a
// card to its comment, so a watch page may also carry `&lc=<comment id>`, once,
// after `v`, which shows that comment first. A comment id is letters, digits, `_`
// and `-`; a reply's id is two such parts with one `.` between them. It is at most
// 120 characters in all, the server's own limit (COMMENT_ID in ae_omni_policies'
// social_comments.py, which admits dots anywhere, so this is the stricter one).
const YOUTUBE_COMMENT = "(?=[A-Za-z0-9_.-]{1,120}$)[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)?";
const YOUTUBE_VIDEO_LINK = new RegExp(
  "^https://(?:studio\\.youtube\\.com/video/[A-Za-z0-9_-]{11}/edit" +
    "|(?:www\\.youtube\\.com/live/|youtu\\.be/)[A-Za-z0-9_-]{11}" +
    `|www\\.youtube\\.com/watch\\?v=[A-Za-z0-9_-]{11}(?:&lc=${YOUTUBE_COMMENT})?)$`,
);

/**
 * True for `https://www.youtube.com/watch?v=<id>`, `https://www.youtube.com/live/<id>`,
 * `https://youtu.be/<id>` and `https://studio.youtube.com/video/<id>/edit` with an 11
 * character video id, for the watch page with `&lc=<comment id>` after it too, and
 * nothing else.
 */
export function isAeYoutubeVideoUrl(url: unknown): url is string {
  if (typeof url !== "string" || !YOUTUBE_VIDEO_LINK.test(url)) return false;
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// SharePoint video file (omnigent-ae patch, 2026-11-29). The Social card's
// collaborator reminder offers "Get the file" for a Short's LinkedIn cut, a
// video the box archived to SharePoint, which the allowlists above refused, so
// the button could only fall back to "Copy link". One shape is admitted: a link
// to an .mp4 file on a one-label SharePoint host, `<label>.sharepoint.com` or
// the personal-site form `<label>-my.sharepoint.com` (the same label rule
// covers both; lower-case only). It is https with no userinfo, port, query or
// fragment, and a punycode label (xn--) is refused so a lookalike tenant cannot
// show in the address bar as Unicode. The path is `/` and then 1 to 1,500
// characters (the server's own limit) of letters, digits and
// `. _ ~ - ! $ & ' ( ) * + , = : @ /`, plus `%XX` escapes (two hex digits). It
// must end in .mp4 in any letter case, with a name before it in the last segment. Refused: any `%` without two hex digits;
// an escape for a control character (`%00` to `%1F`, `%7F`), `/`, `\`, `?`, `#`,
// `;` or `%` itself (so nothing hides a separator or double-encodes); `;` and
// `//` anywhere; and path-info, a segment before the last ending in `.aspx`,
// `.ashx`, `.asmx` or `.svc`, even with trailing dots or spaces, which Windows trims (a page that would run with `x.mp4` as its tail).
// The browser must also read the string back as the same URL. So the button
// only ever opens a video file and any other SharePoint page stays refused. The
// worst an extension can do with it is open a video file link in a new tab;
// SharePoint asks the signed-in person to sign in, and shows nothing otherwise.
const SHAREPOINT_HOST = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.sharepoint\.com\//;
const SHAREPOINT_PATH = /^(?:[A-Za-z0-9._~!$&'()*+,=:@/-]|%[0-9A-Fa-f]{2})+$/;
const SHAREPOINT_PATH_MAX = 1500;
const SHAREPOINT_BAD_ESCAPES = new Set([0x2f, 0x5c, 0x3f, 0x23, 0x3b, 0x25]);
const SHAREPOINT_PAGE_SEGMENT = /\.(?:aspx|ashx|asmx|svc)[. ]*$/i;

/**
 * True for `https://<label>.sharepoint.com/<path>` and
 * `https://<label>-my.sharepoint.com/<path>` where the path ends in `.mp4`, and
 * nothing else (no query, fragment, port, userinfo, other file type, or
 * encoded separator).
 */
export function isAeSharepointFileUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const host = SHAREPOINT_HOST.exec(url);
  if (!host || url.startsWith("https://xn--")) return false;
  const path = url.slice(host[0].length - 1); // starts with the slash
  if (path.length < 2 || path.length > SHAREPOINT_PATH_MAX + 1) return false;
  if (!SHAREPOINT_PATH.test(path) || path.includes("//") || !/[^/]\.mp4$/i.test(path)) return false;
  for (const [, hex] of path.matchAll(/%([0-9A-Fa-f]{2})/g)) {
    const code = parseInt(hex, 16);
    if (code < 0x20 || code === 0x7f || SHAREPOINT_BAD_ESCAPES.has(code)) return false;
  }
  const segments = path.split("/");
  segments.pop();
  const decode = (s: string) =>
    s.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  if (segments.some((seg) => SHAREPOINT_PAGE_SEGMENT.test(decode(seg)))) return false;
  // The browser must read the string as the same URL, character for character.
  try {
    return new URL(url).href === url;
  } catch {
    return false;
  }
}

// Official site links (omnigent-ae patch, 2026-12-31). Two kinds of host are
// admitted: any name under .gov, whose registration is restricted to
// governments, and the exact host names the server lists (`lib/aeLinkHosts.ts`,
// none by default). It is https with a lower-case scheme and host, and no
// userinfo, port, query, fragment, whitespace or trailing dot. A punycode label
// (xn--) is refused so a lookalike cannot show in the address bar as Unicode. A
// path is at most 200 characters of letters, digits and `. _ ~ / -`, so no
// percent escape, with no `//` and no `.` or `..` segment. The link only opens a
// page and carries nothing.
// Each label but the last ends at a dot, so the match stays linear.
const OFFICIAL_SITE_LINK =
  /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\/[A-Za-z0-9._~/-]{0,199})?$/;
const OFFICIAL_SITE_HOST_MAX = 253;
const OFFICIAL_SITE_URL_MAX = "https://".length + OFFICIAL_SITE_HOST_MAX + 200;

/**
 * True for an https page on a .gov host or on one of `listedHosts` (whole names,
 * compared exactly), with a plain path of at most 200 characters or none, and
 * nothing else.
 */
export function isAeOfficialSiteUrl(
  url: unknown,
  listedHosts: readonly string[] = [],
): url is string {
  if (typeof url !== "string" || url.length > OFFICIAL_SITE_URL_MAX) return false;
  const match = OFFICIAL_SITE_LINK.exec(url);
  if (!match) return false;
  const [, host, path = ""] = match;
  if (host.length > OFFICIAL_SITE_HOST_MAX) return false;
  if (!host.endsWith(".gov") && !listedHosts.includes(host)) return false;
  if (host.split(".").some((label) => label.startsWith("xn--"))) return false;
  if (path.includes("//") || path.split("/").some((s) => s === "." || s === "..")) return false;
  // The browser must read the string as the same URL, character for character
  // (a bare host reads back with its slash).
  try {
    const href = new URL(url).href;
    return href === url || (!path && href === `${url}/`);
  } catch {
    return false;
  }
}

/** The error code `navigation.openExternal` rejects with when no tab opened. */
export const AE_POPUP_BLOCKED = "PopupBlocked";

/**
 * Open *url* in a new tab for `navigation.openExternal`, and throw when the
 * browser blocked it (patch P27, 2026-09-27). Upstream opened with
 * `noopener,noreferrer`, which makes `window.open` return null even on
 * success, so a tab that iOS Safari blocked (the open runs one MessagePort
 * hop after the tap) looked like success and the extension never offered its
 * fallback. Now the tab opens without `noopener`, and its `opener` is cleared
 * at once, which keeps noopener's protection; a null window means blocked.
 * Native shells keep upstream's call: their window-open policy routes the
 * link to the system browser and reports null regardless (see
 * `followLinkWithPopupFallback` in ChatMarkdown.tsx).
 */
export function aeOpenExternalWindow(url: string): void {
  if (isNativeShell()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const opened = window.open(url, "_blank");
  if (!opened) {
    throw new ExtensionHostServiceError(
      AE_POPUP_BLOCKED,
      "The browser blocked the new tab; allow pop-ups for this site or copy the link",
    );
  }
  opened.opener = null;
}
