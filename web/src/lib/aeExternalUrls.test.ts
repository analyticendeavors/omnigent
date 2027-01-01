import { describe, expect, it } from "vitest";
import {
  isAeAzureCostLinkUrl,
  isAeDatabricksLinkUrl,
  isAeFabricAdminLinkUrl,
  isAeGithubLinkUrl,
  isAeLinkedinShareUrl,
  isAeOfficialSiteUrl,
  isAeSharepointFileUrl,
  isAeYoutubePostsUrl,
  isAeYoutubeVideoUrl,
} from "./aeExternalUrls";
import { AE_LINK_HOSTS_MAX, parseAeLinkHosts } from "./aeLinkHosts";
import officialSites from "./aeOfficialSiteCases.json";

describe("isAeGithubLinkUrl", () => {
  const RUN = "https://github.com/analyticendeavors/omnigent-ae/actions/runs/12";
  it.each([
    "https://github.com/analyticendeavors/omnigent-ae/pull/57",
    "https://github.com/analyticendeavors/omnigent-ae/issues/28",
    "https://github.com/omnigent-ai/omnigent/pull/6935/files",
    "https://github.com/omnigent-ai/omnigent/pull/6935/commits",
    "https://github.com/omnigent-ai/omnigent/pull/6935/checks",
    "https://github.com/acme/repo.name_x/pull/1#issuecomment-1234567",
    "https://github.com/acme/repo/issues/9#discussion_r42",
    "https://github.com/A-b.c_d/E.f-g_h/pull/1234567890",
    "https://github.com/acme/repo/security/dependabot",
    "https://github.com/acme/repo/security/dependabot/42",
    "https://github.com/acme/repo/security/dependabot/3#x",
    "https://github.com/analyticendeavors/omnigent-ae/actions/runs/12",
    RUN.replace("omnigent-ae", "a.b_c").replace(/12$/, "12345678901234567890"),
  ])("accepts %s", (url) => {
    expect(isAeGithubLinkUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["null", null],
    ["empty", ""],
    ["javascript", "javascript:alert(1)//https://github.com/a/b/pull/1"],
    ["data", "data:text/html,https://github.com/a/b/pull/1"],
    ["http", "http://github.com/a/b/pull/1"],
    ["protocol relative", "//github.com/a/b/pull/1"],
    ["another host", "https://gitlab.com/a/b/pull/1"],
    ["a subdomain", "https://gist.github.com/a/b/pull/1"],
    ["a lookalike host", "https://github.com.evil.example/a/b/pull/1"],
    ["a lookalike suffix", "https://evilgithub.com/a/b/pull/1"],
    ["uppercase host", "https://GitHub.com/a/b/pull/1"],
    ["userinfo", "https://user@github.com/a/b/pull/1"],
    ["userinfo lookalike", "https://github.com@evil.example/a/b/pull/1"],
    ["a port", "https://github.com:443/a/b/pull/1"],
    ["another port", "https://github.com:8443/a/b/pull/1"],
    ["a query", "https://github.com/a/b/pull/1?tab=files"],
    ["an empty query", "https://github.com/a/b/pull/1?"],
    ["a query after a suffix", "https://github.com/a/b/pull/1/files?diff=split"],
    ["an extra path segment", "https://github.com/a/b/pull/1/merge"],
    ["a trailing slash", "https://github.com/a/b/pull/1/"],
    ["a nested path", "https://github.com/a/b/c/pull/1"],
    ["a missing repo", "https://github.com/a/pull/1"],
    ["another page kind", "https://github.com/a/b/settings/1"],
    ["a suffix on an issue", "https://github.com/a/b/issues/1/files"],
    ["an encoded slash", "https://github.com/a%2Fb/c/pull/1"],
    ["an encoded dot", "https://github.com/a/%2e%2e/pull/1"],
    ["a dot segment", "https://github.com/a/../pull/1"],
    ["a single dot segment", "https://github.com/./b/pull/1"],
    ["a backslash", "https://github.com\\@evil.example/a/b/pull/1"],
    ["zero", "https://github.com/a/b/pull/0"],
    ["a leading zero", "https://github.com/a/b/pull/01"],
    ["a negative number", "https://github.com/a/b/pull/-1"],
    ["not a number", "https://github.com/a/b/pull/abc"],
    ["too many digits", "https://github.com/a/b/pull/12345678901"],
    ["an empty fragment", "https://github.com/a/b/pull/1#"],
    ["a fragment with a script", "https://github.com/a/b/pull/1#<script>"],
    ["whitespace", " https://github.com/a/b/pull/1"],
    ["a trailing newline", "https://github.com/a/b/pull/1\n"],
    ["a tab inside", "https://github.com/a/b/pu\tll/1"],
    ["a non-ASCII owner", "https://github.com/ａ/b/pull/1"],
    ["the security page", "https://github.com/a/b/security"],
    ["the advisories page", "https://github.com/a/b/security/advisories"],
    ["one advisory", "https://github.com/a/b/security/advisories/GHSA-xxxx-xxxx-xxxx"],
    ["an alert list query", "https://github.com/a/b/security/dependabot?q=x"],
    ["alert zero", "https://github.com/a/b/security/dependabot/0"],
    ["an alert with a suffix", "https://github.com/a/b/security/dependabot/1/x"],
    ["a trailing slash on the alert list", "https://github.com/a/b/security/dependabot/"],
    ["an upper-case alert list", "https://github.com/a/b/security/Dependabot"],
    ["an encoded alert path", "https://github.com/a/b/security/%64ependabot"],
    ["a dot-segment owner on the alert list", "https://github.com/../x/security/dependabot"],
    [
      "a lookalike host on the alert list",
      "https://github.com.evil.example/a/b/security/dependabot",
    ],
    ["a run of another owner", RUN.replace("analyticendeavors", "other")],
    ["a run of a lookalike owner", RUN.replace("analyticendeavors", "analyticendeavors-x")],
    ["a run of an upper-case owner", RUN.replace("analyticendeavors", "AnalyticEndeavors")],
    ["a run over http", RUN.replace("https:", "http:")],
    ["a run on another host", RUN.replace("github.com", "github.com.evil.example")],
    ["a run with userinfo", RUN.replace("https://", "https://evil.example@")],
    ["a run with a port", RUN.replace("github.com", "github.com:8443")],
    ["a run with a query", `${RUN}?pr=1`],
    ["a run with a fragment", `${RUN}#summary`],
    ["a run with a trailing slash", `${RUN}/`],
    ["a run with a trailing newline", `${RUN}\n`],
    ["a run's job", `${RUN}/job/3`],
    ["a run's attempt", `${RUN}/attempts/2`],
    ["a run's rerun", `${RUN}/rerun`],
    ["a run that is no number", RUN.replace("/12", "/latest")],
    ["a run number over 20 digits", `${RUN}${"0".repeat(19)}`],
    ["the run list", RUN.replace("/12", "")],
    ["a workflow page", RUN.replace("runs/12", "workflows/ci.yml")],
    ["a run in a dot-segment repo", RUN.replace("omnigent-ae", "..")],
    ["a run with an encoded character", RUN.replace("runs", "%72uns")],
  ])("rejects %s", (_name, url) => {
    expect(isAeGithubLinkUrl(url)).toBe(false);
  });
});

describe("isAeFabricAdminLinkUrl", () => {
  const GUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
  const AZURE = `https://portal.azure.com/#resource/subscriptions/${GUID}/resourceGroups/rg-fabric.prod_1/providers/Microsoft.Fabric/capacities/aetraining/overview`;

  it.each([
    AZURE,
    "https://app.fabric.microsoft.com/admin-portal/capacities",
    `https://portal.azure.com/#resource/subscriptions/${GUID.toUpperCase()}/resourceGroups/RG(1)/providers/Microsoft.Fabric/capacities/A-b/overview`,
  ])("accepts %s", (url) => {
    expect(isAeFabricAdminLinkUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["null", null],
    ["javascript", "javascript:alert(1)//https://portal.azure.com/"],
    ["http azure", AZURE.replace("https:", "http:")],
    ["http fabric", "http://app.fabric.microsoft.com/admin-portal/capacities"],
    ["another host", AZURE.replace("portal.azure.com", "portal.azure.com.evil.example")],
    ["a lookalike host", AZURE.replace("portal.azure.com", "evilportal.azure.com")],
    ["a subdomain", AZURE.replace("portal.azure.com", "x.portal.azure.com")],
    ["userinfo", AZURE.replace("https://", "https://evil.example@")],
    ["userinfo on fabric", "https://x@app.fabric.microsoft.com/admin-portal/capacities"],
    ["a port", AZURE.replace("azure.com", "azure.com:8443")],
    ["a query on azure", AZURE.replace("/#", "/?x=1#")],
    ["a query on fabric", "https://app.fabric.microsoft.com/admin-portal/capacities?x=1"],
    ["a fragment on fabric", "https://app.fabric.microsoft.com/admin-portal/capacities#x"],
    ["a trailing slash on fabric", "https://app.fabric.microsoft.com/admin-portal/capacities/"],
    ["a longer fabric path", "https://app.fabric.microsoft.com/admin-portal/capacities/x"],
    ["another fabric page", "https://app.fabric.microsoft.com/admin-portal/tenantSettings"],
    ["an extra azure path", AZURE.replace("/overview", "/overview/delete")],
    ["a trailing azure query", `${AZURE}?x=1`],
    ["another blade", AZURE.replace("/overview", "/configuration")],
    [
      "another provider",
      AZURE.replace("Microsoft.Fabric/capacities", "Microsoft.Compute/virtualMachines"),
    ],
    ["another Fabric type", AZURE.replace("capacities/aetraining", "workspaces/aetraining")],
    ["different case provider", AZURE.replace("Microsoft.Fabric", "microsoft.fabric")],
    ["different case type", AZURE.replace("capacities", "Capacities")],
    ["a short guid", AZURE.replace(GUID, "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4")],
    ["a non-hex guid", AZURE.replace(GUID, "zb1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d")],
    ["a slash in the group", AZURE.replace("rg-fabric.prod_1", "rg/x")],
    ["an encoded group", AZURE.replace("rg-fabric.prod_1", "rg%2Fx")],
    ["a dot group", AZURE.replace("rg-fabric.prod_1", "..")],
    ["an empty name", AZURE.replace("capacities/aetraining", "capacities/")],
    ["an underscore name", AZURE.replace("aetraining", "ae_training")],
    ["a long name", AZURE.replace("aetraining", "a".repeat(64))],
    ["a missing hash", AZURE.replace("/#resource", "/resource")],
    ["whitespace", ` ${AZURE}`],
    ["a trailing newline", `${AZURE}\n`],
  ])("rejects %s", (_name, url) => {
    expect(isAeFabricAdminLinkUrl(url)).toBe(false);
  });
});

describe("isAeDatabricksLinkUrl", () => {
  const HOST = "https://dbc-00000000-0000.cloud.databricks.com";
  const WAREHOUSE = `${HOST}/sql/warehouses/0123456789abcdef`;

  it.each([
    ["the workspace", HOST],
    ["the workspace with its slash", `${HOST}/`],
    ["a warehouse", WAREHOUSE],
    ["a named workspace", "https://acme.cloud.databricks.com"],
    ["a label holding xn-- later", "https://abxn--c.cloud.databricks.com"],
  ])("admits %s", (_name, url) => {
    expect(isAeDatabricksLinkUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", HOST.replace("https:", "http:")],
    ["another host", `${HOST}.evil.example`],
    ["a lookalike domain", HOST.replace("cloud.databricks.com", "cloud-databricks.com")],
    ["a nested subdomain", HOST.replace("https://", "https://x.")],
    ["the bare domain", "https://cloud.databricks.com"],
    ["Azure Databricks", "https://adb-1234567890123456.7.azuredatabricks.net"],
    ["userinfo", HOST.replace("https://", "https://evil.example@")],
    ["a port", `${HOST}:8443`],
    ["a query", `${HOST}/?x=1`],
    ["a fragment", `${HOST}/#x`],
    ["another page", `${HOST}/sql/editor`],
    ["a longer warehouse path", `${WAREHOUSE}/monitoring`],
    ["a short warehouse id", WAREHOUSE.slice(0, -1)],
    ["an upper case warehouse id", `${HOST}/sql/warehouses/0123456789ABCDEF`],
    ["an upper case host", `https://${HOST.slice("https://".length).toUpperCase()}`],
    ["a punycode label", "https://xn--80ak6aa92e.cloud.databricks.com"],
    [
      "a punycode warehouse",
      "https://xn--80ak6aa92e.cloud.databricks.com/sql/warehouses/0123456789abcdef",
    ],
    ["a trailing dot", HOST.replace(".com", ".com.")],
    ["a space", `${HOST} `],
    ["a tab", `${HOST}\t`],
    ["an encoded warehouse id", `${HOST}/sql/warehouses/0123456789abcde%66`],
    ["a backslash", `${HOST}\\sql/warehouses/0123456789abcdef`],
    ["a leading hyphen", "https://-acme.cloud.databricks.com"],
    ["an encoded path", `${HOST}/sql%2Fwarehouses/0123456789abcdef`],
    ["a trailing newline", `${HOST}\n`],
  ])("rejects %s", (_name, url) => {
    expect(isAeDatabricksLinkUrl(url)).toBe(false);
  });
});

describe("isAeAzureCostLinkUrl", () => {
  const COST = "https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/costanalysis";

  it("admits the cost analysis page", () => {
    expect(isAeAzureCostLinkUrl(COST)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", COST.replace("https:", "http:")],
    ["another host", COST.replace("portal.azure.com", "portal.azure.com.evil.example")],
    ["a lookalike host", COST.replace("portal.azure.com", "portal-azure.com")],
    ["userinfo", COST.replace("https://", "https://evil.example@")],
    ["a port", COST.replace("azure.com", "azure.com:8443")],
    ["a query", COST.replace("/#", "/?x=1#")],
    ["another blade", COST.replace("costanalysis", "overview")],
    ["a scope appended", `${COST}/scope/%2Fsubscriptions%2F0`],
    ["a trailing space", `${COST} `],
    ["a trailing newline", `${COST}\n`],
    ["an upper case host", COST.replace("portal.azure.com", "PORTAL.AZURE.COM")],
  ])("rejects %s", (_name, url) => {
    expect(isAeAzureCostLinkUrl(url)).toBe(false);
  });
});

describe("isAeLinkedinShareUrl", () => {
  const BASE = "https://www.linkedin.com/feed/?shareActive=true";
  const withText = (text: string) =>
    `${BASE}&text=${encodeURIComponent(text).replace(/'/g, "%27")}`;

  it.each([
    ["the bare share box", BASE],
    ["plain text", withText("New video is up")],
    [
      "newlines, punctuation and a link",
      withText("Line one\n\nLine two! (a) 'b' *c* https://youtu.be/abc?x=1&y=2#t"),
    ],
    ["non-ASCII text and an emoji", withText("café \u{1F680} \u65E5\u672C")],
    ["exactly 3,000 characters", withText("a".repeat(3000))],
    ["3,000 emoji", withText("\u{1F680}".repeat(3000))],
  ])("admits %s", (_name, url) => {
    expect(isAeLinkedinShareUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", BASE.replace("https:", "http:")],
    ["another host", BASE.replace("www.linkedin.com", "www.linkedin.com.evil.example")],
    ["no www", BASE.replace("www.", "")],
    ["userinfo", BASE.replace("https://", "https://evil.example@")],
    ["a port", BASE.replace("linkedin.com", "linkedin.com:8443")],
    ["another path", BASE.replace("/feed/", "/messaging/")],
    ["no shareActive", "https://www.linkedin.com/feed/"],
    ["shareActive false", BASE.replace("true", "false")],
    ["a second parameter", `${BASE}&url=https%3A%2F%2Fevil.example`],
    ["a parameter before text", `${BASE}&x=1&text=hi`],
    ["text twice", `${withText("a")}&text=b`],
    ["a fragment", `${BASE}#x`],
    ["a fragment after text", `${withText("hi")}#x`],
    ["empty text", `${BASE}&text=`],
    ["a bare apostrophe in text", `${BASE}&text=it's`],
    ["a raw space in text", `${BASE}&text=hello world`],
    ["a raw ampersand in text", `${BASE}&text=a&b=c`],
    ["lower-case escapes", `${BASE}&text=%e2%9c%93`],
    ["a bad escape", `${BASE}&text=%zz`],
    ["a lone continuation byte", `${BASE}&text=%80`],
    ["3,001 characters", withText("a".repeat(3001))],
    ["3,001 emoji", withText("\u{1F680}".repeat(3001))],
    ["a trailing space", `${BASE} `],
    ["a trailing newline", `${BASE}\n`],
    ["an upper case host", BASE.replace("www.linkedin.com", "WWW.LINKEDIN.COM")],
  ])("rejects %s", (_name, url) => {
    expect(isAeLinkedinShareUrl(url)).toBe(false);
  });
});

describe("isAeYoutubePostsUrl", () => {
  const ID = "UCQSSIe3typhsBuFEoTeeqLg";
  const POSTS = `https://www.youtube.com/channel/${ID}/posts`;
  const HELD = `https://studio.youtube.com/channel/${ID}/comments`;

  it.each([
    ["a channel Posts tab", POSTS],
    [
      "an id with hyphen and underscore",
      "https://www.youtube.com/channel/UCjlfQwqb-0S40XQ8seYPLSw/posts",
    ],
    ["an id with an underscore", "https://www.youtube.com/channel/UC_abcdefghijklmnopqrstu/posts"],
    ["a channel's comments in Studio", HELD],
  ])("admits %s", (_name, url) => {
    expect(isAeYoutubePostsUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", POSTS.replace("https:", "http:")],
    ["another host", POSTS.replace("www.youtube.com", "www.youtube.com.evil.example")],
    ["no www", POSTS.replace("www.", "")],
    ["userinfo", POSTS.replace("https://", "https://evil.example@")],
    ["a port", POSTS.replace("youtube.com", "youtube.com:8443")],
    ["an id that does not start with UC", POSTS.replace("UCQ", "UDQ")],
    ["a short id", POSTS.replace(ID, ID.slice(0, 22))],
    ["a long id", POSTS.replace(ID, `${ID}x`)],
    ["a handle", "https://www.youtube.com/@analyticendeavors/posts"],
    ["another tab", POSTS.replace("/posts", "/videos")],
    ["a query", `${POSTS}?x=1`],
    ["a fragment", `${POSTS}#x`],
    ["a trailing slash", `${POSTS}/`],
    ["an encoded character", POSTS.replace("Q", "%51")],
    ["a trailing newline", `${POSTS}\n`],
    ["Studio comments over http", HELD.replace("https:", "http:")],
    ["Studio comments on another host", HELD.replace(".com", ".com.evil.example")],
    ["comments on the www host", HELD.replace("studio.", "www.")],
    ["posts on the Studio host", POSTS.replace("www.", "studio.")],
    ["Studio comments with userinfo", HELD.replace("https://", "https://evil.example@")],
    ["Studio comments with a port", HELD.replace(".com", ".com:8443")],
    ["Studio comments of no channel id", HELD.replace("UCQ", "UDQ")],
    ["Studio comments with a short id", HELD.replace(ID, ID.slice(0, 23))],
    ["Studio comments with a long id", HELD.replace(ID, `${ID}x`)],
    ["another Studio page", HELD.replace("/comments", "/videos")],
    ["a page under Studio comments", `${HELD}/inbox`],
    ["Studio comments of a video", "https://studio.youtube.com/video/dQw4w9WgXcQ/comments"],
    ["Studio comments with a query", `${HELD}?filter=x`],
    ["Studio comments with a fragment", `${HELD}#x`],
    ["Studio comments with a trailing slash", `${HELD}/`],
    ["Studio comments with a trailing newline", `${HELD}\n`],
  ])("rejects %s", (_name, url) => {
    expect(isAeYoutubePostsUrl(url)).toBe(false);
  });
});

describe("isAeYoutubeVideoUrl", () => {
  const ID = "dQw4w9WgXcQ";
  const WATCH = `https://www.youtube.com/watch?v=${ID}`;
  // Made up, in YouTube's shape: 26 characters, and a reply's 22 more after a dot.
  const COMMENT = "UgxAbCdEfGhIjKlMn_-4AaABAg";
  const REPLY = `${COMMENT}.9aBcDeFgHiJ9kLmNoPqRsT`;

  it.each([
    ["a watch page", WATCH],
    ["a top-level comment", `${WATCH}&lc=${COMMENT}`],
    ["a reply to a comment", `${WATCH}&lc=${REPLY}`],
    ["a comment id at the length limit", `${WATCH}&lc=${"a".repeat(120)}`],
    ["a reply id at the length limit", `${WATCH}&lc=${"a".repeat(60)}.${"b".repeat(59)}`],
    ["a live page", `https://www.youtube.com/live/${ID}`],
    ["a short link", `https://youtu.be/${ID}`],
    ["an id with hyphen and underscore", "https://www.youtube.com/watch?v=a-b_c-d_e-f"],
    ["a Studio edit page", `https://studio.youtube.com/video/${ID}/edit`],
  ])("admits %s", (_name, url) => {
    expect(isAeYoutubeVideoUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", WATCH.replace("https:", "http:")],
    ["another host", WATCH.replace("www.youtube.com", "www.youtube.com.evil.example")],
    ["no www", WATCH.replace("www.", "")],
    ["the m. host", WATCH.replace("www.", "m.")],
    ["a www short link", `https://www.youtu.be/${ID}`],
    ["userinfo", WATCH.replace("https://", "https://evil.example@")],
    ["a port", WATCH.replace("youtube.com", "youtube.com:8443")],
    ["a short id", WATCH.replace(ID, ID.slice(0, 10))],
    ["a long id", `${WATCH}x`],
    ["an id with another character", WATCH.replace("Q", ".")],
    ["a second parameter", `${WATCH}&t=30`],
    ["a parameter before v", `https://www.youtube.com/watch?t=30&v=${ID}`],
    ["a fragment", `${WATCH}#t=30`],
    ["a trailing slash", `https://youtu.be/${ID}/`],
    ["a query on a short link", `https://youtu.be/${ID}?si=abc`],
    ["a query on a live page", `https://www.youtube.com/live/${ID}?si=abc`],
    ["an embed page", `https://www.youtube.com/embed/${ID}`],
    ["a Shorts page", `https://www.youtube.com/shorts/${ID}`],
    ["a Studio edit page with a trailing slash", `https://studio.youtube.com/video/${ID}/edit/`],
    ["a Studio edit page with a query", `https://studio.youtube.com/video/${ID}/edit?x=1`],
    ["a Studio edit page with a fragment", `https://studio.youtube.com/video/${ID}/edit#f`],
    ["a Studio edit page over http", `http://studio.youtube.com/video/${ID}/edit`],
    [
      "a Studio edit page with a 10 character id",
      `https://studio.youtube.com/video/${ID.slice(0, 10)}/edit`,
    ],
    ["a Studio edit page with a 12 character id", `https://studio.youtube.com/video/${ID}x/edit`],
    ["another Studio path", `https://studio.youtube.com/video/${ID}/analytics`],
    [
      "a Studio edit page with userinfo",
      `https://studio.youtube.com/video/${ID}/edit`.replace("https://", "https://evil.example@"),
    ],
    ["a Studio edit page with a port", `https://studio.youtube.com:8443/video/${ID}/edit`],
    ["an encoded character", WATCH.replace("Q", "%51")],
    ["an upper case host", WATCH.replace("www.youtube.com", "WWW.YOUTUBE.COM")],
    ["a trailing newline", `${WATCH}\n`],
    ["an empty lc", `${WATCH}&lc=`],
    ["lc without a value", `${WATCH}&lc`],
    ["two lc", `${WATCH}&lc=${COMMENT}&lc=${COMMENT}`],
    ["lc before v", `https://www.youtube.com/watch?lc=${COMMENT}&v=${ID}`],
    ["lc without v", `https://www.youtube.com/watch?lc=${COMMENT}`],
    ["a parameter after lc", `${WATCH}&lc=${COMMENT}&t=30`],
    ["a parameter between v and lc", `${WATCH}&t=30&lc=${COMMENT}`],
    ["another parameter with a comment id", `${WATCH}&LC=${COMMENT}`],
    ["a fragment after lc", `${WATCH}&lc=${COMMENT}#t`],
    ["a trailing newline after lc", `${WATCH}&lc=${COMMENT}\n`],
    ["an escaped ampersand", `${WATCH}&amp;lc=${COMMENT}`],
    ["an encoded character in lc", `${WATCH}&lc=${COMMENT}%2E9a`],
    ["another character in lc", `${WATCH}&lc=${COMMENT}+9a`],
    ["a reply id with two dots", `${WATCH}&lc=${REPLY}.9a`],
    ["two dots together in lc", `${WATCH}&lc=${COMMENT}..9a`],
    ["lc starting with a dot", `${WATCH}&lc=.${COMMENT}`],
    ["lc ending with a dot", `${WATCH}&lc=${COMMENT}.`],
    ["an lc over the length limit", `${WATCH}&lc=${"a".repeat(121)}`],
    ["a reply id over the length limit", `${WATCH}&lc=${"a".repeat(60)}.${"b".repeat(60)}`],
    ["lc on a live page", `https://www.youtube.com/live/${ID}?lc=${COMMENT}`],
    ["lc on a short link", `https://youtu.be/${ID}?lc=${COMMENT}`],
    ["lc on another host", `https://www.youtube.com.evil.example/watch?v=${ID}&lc=${COMMENT}`],
  ])("rejects %s", (_name, url) => {
    expect(isAeYoutubeVideoUrl(url)).toBe(false);
  });
});

describe("isAeSharepointFileUrl", () => {
  it.each([
    "https://contoso.sharepoint.com/sites/team/Shared%20Documents/clips/My%20Short%20(Pat)%20v2.mp4",
    "https://contoso-my.sharepoint.com/personal/pat_example_com/Documents/Videos/My%20Short%20(Pat).mp4",
    "https://contoso.sharepoint.com/sites/team/Shared%20Documents/clip.MP4",
    "https://contoso.sharepoint.com/sites/t/a%28b%29%20c.mp4",
    "https://contoso.sharepoint.com/a.mp4",
  ])("accepts %s", (url) => {
    expect(isAeSharepointFileUrl(url)).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["http", "http://contoso.sharepoint.com/sites/t/a.mp4"],
    ["a query", "https://contoso.sharepoint.com/sites/t/a.mp4?download=1"],
    ["a fragment", "https://contoso.sharepoint.com/sites/t/a.mp4#t=5"],
    ["a port", "https://contoso.sharepoint.com:8443/sites/t/a.mp4"],
    ["userinfo", `https://pat${"@"}contoso.sharepoint.com/sites/t/a.mp4`],
    ["a lookalike suffix", "https://sharepoint.com.example.org/sites/t/a.mp4"],
    ["a lookalike prefix", "https://example-sharepoint.com/sites/t/a.mp4"],
    ["a lookalike tld", "https://x.sharepoint.com.evil/sites/t/a.mp4"],
    ["a two-label subdomain", "https://a.b.sharepoint.com/sites/t/a.mp4"],
    ["a punycode label", "https://xn--contoso-9ya.sharepoint.com/sites/t/a.mp4"],
    ["a folder", "https://contoso.sharepoint.com/sites/t/Shared%20Documents/"],
    ["a page", "https://contoso.sharepoint.com/sites/t/a.mp4.html"],
    ["no path", "https://contoso.sharepoint.com"],
    ["a raw space", "https://contoso.sharepoint.com/sites/t/My Short.mp4"],
    ["a dot segment", "https://contoso.sharepoint.com/sites/t/../a.mp4"],
    ["a control escape", "https://contoso.sharepoint.com/a%00.mp4"],
    ["a bad escape", "https://contoso.sharepoint.com/a%zz.mp4"],
    ["an encoded slash", "https://contoso.sharepoint.com/a%2Fb.mp4"],
    ["an encoded backslash", "https://contoso.sharepoint.com/a%5Cb.mp4"],
    ["an encoded question mark", "https://contoso.sharepoint.com/a.aspx%3Fx=.mp4"],
    ["an encoded hash", "https://contoso.sharepoint.com/a%23.mp4"],
    ["a double encoding", "https://contoso.sharepoint.com/a%25.mp4"],
    ["a semicolon", "https://contoso.sharepoint.com/a;b.mp4"],
    ["a page then a semicolon", "https://contoso.sharepoint.com/p.aspx;.mp4"],
    ["a double slash", "https://contoso.sharepoint.com//evil.example/a.mp4"],
    ["aspx path-info", "https://contoso.sharepoint.com/sites/x/SitePages/Home.aspx/x.mp4"],
    ["ashx path-info", "https://contoso.sharepoint.com/h.ASHX/x.mp4"],
    ["encoded aspx path-info", "https://contoso.sharepoint.com/h%2Easpx/x.mp4"],
    ["aspx with a trailing dot", "https://contoso.sharepoint.com/h.aspx./x.mp4"],
    ["aspx with an encoded trailing space", "https://contoso.sharepoint.com/h.aspx%20/x.mp4"],
    ["aspx with dots and spaces", "https://contoso.sharepoint.com/h.ASPX.%20./x.mp4"],
    ["a nameless file", "https://contoso.sharepoint.com/.mp4"],
    ["a nameless file in a folder", "https://contoso.sharepoint.com/a/.mp4"],
    ["a query that ends in .mp4", "https://contoso.sharepoint.com/a?x=.mp4"],
    ["a fragment that ends in .mp4", "https://contoso.sharepoint.com/a#.mp4"],
    ["a backslash", "https://contoso.sharepoint.com/a\\b.mp4"],
    ["an encoded dot segment", "https://contoso.sharepoint.com/sites/t/%2e%2e/a.mp4"],
    ["an upper-case host", "https://Contoso.sharepoint.com/a.mp4"],
    ["a leading hyphen", "https://-contoso.sharepoint.com/a.mp4"],
    ["a trailing hyphen", "https://contoso-.sharepoint.com/a.mp4"],
    ["xn-- on a -my host", "https://xn--contoso-my.sharepoint.com/a.mp4"],
    ["a trailing-dot host", "https://contoso.sharepoint.com./a.mp4"],
    ["a caret", "https://contoso.sharepoint.com/a^b.mp4"],
    ["a double quote", 'https://contoso.sharepoint.com/a"b.mp4'],
    ["a path of 1,501 characters", `https://contoso.sharepoint.com/${"a".repeat(1497)}.mp4`],
  ])("refuses %s", (_name, url) => {
    expect(isAeSharepointFileUrl(url)).toBe(false);
  });

  it("accepts a path of exactly 1,500 characters", () => {
    expect(isAeSharepointFileUrl(`https://contoso.sharepoint.com/${"a".repeat(1496)}.mp4`)).toBe(
      true,
    );
  });

  it("refuses a string the browser reads back differently", () => {
    // The URL parser rewrites a bare "{" to "%7B", so the string fails the round trip.
    expect(isAeSharepointFileUrl("https://contoso.sharepoint.com/sites/t/a{b.mp4")).toBe(false);
  });
});

describe("isAeOfficialSiteUrl", () => {
  // The same list is read by the server's tests, so the two sides cannot drift.
  it.each(officialSites.cases)("$name", ({ url, opens }) => {
    expect(isAeOfficialSiteUrl(url, officialSites.listed)).toBe(opens);
  });

  it.each(officialSites.cases)("$name, with no listed host", ({ url, opens }) => {
    const host = /^https:\/\/([^/]+)/.exec(url)?.[1] ?? "";
    expect(isAeOfficialSiteUrl(url)).toBe(opens && host.endsWith(".gov"));
  });

  it.each([undefined, null, 1, {}, ["https://www.example-agency.gov"]])(
    "refuses the non-string %j",
    (url) => {
      expect(isAeOfficialSiteUrl(url)).toBe(false);
    },
  );
});

describe("parseAeLinkHosts", () => {
  it("keeps a list of well-formed names", () => {
    expect(parseAeLinkHosts(officialSites.listed)).toEqual(officialSites.listed);
  });

  it.each([...officialSites.malformedEntries, 1, null])(
    "reads a list holding %j as no list",
    (entry) => {
      expect(parseAeLinkHosts([...officialSites.listed, entry])).toEqual([]);
    },
  );

  it.each([undefined, null, "contoso.example", { 0: "contoso.example" }])(
    "reads %j as no list",
    (value) => {
      expect(parseAeLinkHosts(value)).toEqual([]);
    },
  );

  it("refuses a list that is too long", () => {
    const hosts = Array.from({ length: AE_LINK_HOSTS_MAX + 1 }, (_, i) => `h${i}.example`);
    expect(parseAeLinkHosts(hosts)).toEqual([]);
    expect(parseAeLinkHosts(hosts.slice(1))).toHaveLength(AE_LINK_HOSTS_MAX);
  });
});
