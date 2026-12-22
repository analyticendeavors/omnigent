import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeLinkLabel, aeLinkParts } from "@/lib/aeLinkLabel";
import { AeLinkedText } from "./AeLinkedText";

const getSessionSlim = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sessionsApi", () => ({ getSessionSlim }));
const Where = () => <i data-testid="where">{useLocation().pathname}</i>;

afterEach(cleanup);

const CHAT = "0f0e59ed993446efa42135a5e80b95a1";
const GH = "https://github.com/acme/widgets";

describe("aeLinkLabel", () => {
  it.each([
    [`${GH}/actions/workflows/release.yml`, "widgets - release.yml"],
    [GH, "widgets"],
    [`${GH}/pull/12`, "widgets - PR 12"],
    [`${GH}/pull/12/files`, "widgets - PR 12 files"],
    [`${GH}/issues/7#issuecomment-1`, "widgets - issue 7"],
    [`${GH}/actions/runs/99`, "widgets - run 99"],
    [`${GH}/commit/0123456789abcdef`, "widgets - commit 0123456"],
    [`${GH}/releases/tag/v1.2.0`, "widgets - release v1.2.0"],
    [`${GH}/blob/main/docs/My%20notes.md`, "widgets - My notes.md"],
    ["https://github.com/settings/tokens", "github.com - tokens"],
    ["https://www.example.com/", "example.com"],
    ["https://admin.microsoft.com/#/users", "admin.microsoft.com - users"],
    ["https://studio.youtube.com/video/abc/edit?x=1", "studio.youtube.com - edit"],
    // The real site is named, never the one the address pretends to be.
    ["https://github.com@evil.example/o/r/pull/1", "evil.example - 1"],
    ["https://example.com/%E0%A4%A", "example.com - %E0%A4%A"],
  ])("names %s", (href, label) => expect(aeLinkLabel(href)).toBe(label));

  it("cuts a long page from its end and a long site from its start, so the real site shows", () => {
    expect(aeLinkLabel(`https://example.com/${"a".repeat(200)}`)).toBe(
      `example.com - ${"a".repeat(39)}…`,
    );
    const label = aeLinkLabel("https://github.com.acme.widgets.actions.workflows.evil.example/x");
    expect(label).toMatch(/^….*\.evil\.example - x$/);
    expect(label).not.toContain("github.com");
  });

  it("refuses what is not a web link", () => {
    expect(aeLinkLabel("javascript:alert(1)")).toBeNull();
    expect(aeLinkLabel("https://")).toBeNull();
  });
});

describe("aeLinkParts", () => {
  const hrefs = (text: string) => aeLinkParts(text).flatMap((p) => ("href" in p ? [p.href] : []));

  it("leaves the sentence's punctuation outside the link", () => {
    expect(aeLinkParts(`Open ${GH}/pull/1. Then (see ${GH}/issues/2), done`)).toEqual([
      { text: "Open " },
      { href: `${GH}/pull/1`, label: "widgets - PR 1" },
      { text: ". Then (see " },
      { href: `${GH}/issues/2`, label: "widgets - issue 2" },
      { text: "), done" },
    ]);
    const glyph = "https://en.wikipedia.org/wiki/Star_(glyph)";
    expect(hrefs(`${glyph}.`)).toEqual([glyph]);
    expect(hrefs(`[the star](${glyph})`)).toEqual([glyph]);
    expect(hrefs(`“${GH}” and ${GH}… or ‘${GH}’`)).toEqual([GH, GH, GH]);
    expect(hrefs("[see http://[::1]]")).toEqual(["http://[::1]"]);
  });

  it("keeps a markdown link's own words and adds the site it opens", () => {
    expect(aeLinkParts(`Read [the notes](${GH}/pull/1) first`)).toEqual([
      { text: "Read " },
      { href: `${GH}/pull/1`, label: "the notes (github.com)" },
      { text: " first" },
    ]);
    const label = (text: string) => aeLinkParts(text).flatMap((p) => ("href" in p ? p.label : []));
    expect(label("[github.com/settings/tokens](https://evil.example/x)")).toEqual([
      "github.com/settings/tokens (evil.example)",
    ]);
    expect(label("[https://github.com](https://evil.example/x)")).toEqual(["evil.example - x"]);
  });

  it("links another chat's own path, and no other path", () => {
    expect(hrefs(`see /c/${CHAT}, then [Build](/c/${CHAT})`)).toEqual([`/c/${CHAT}`, `/c/${CHAT}`]);
    expect(hrefs(`src/c/${CHAT} /c/short [x](/c/short) /srv/a`)).toEqual([]);
  });

  it("passes text with no web link through whole", () => {
    expect(aeLinkParts("Run it on [a] (b), then ftp://x")).toEqual([
      { text: "Run it on [a] (b), then ftp://x" },
    ]);
    expect(aeLinkParts("")).toEqual([]);
  });
});

describe("AeLinkedText", () => {
  it("draws a named link that opens in a new tab and carries its address", () => {
    const { container } = render(
      <p>
        <AeLinkedText text={`open ${GH}/actions/workflows/release.yml signed in`} />
      </p>,
    );
    const link = screen.getByRole("link", { name: "widgets - release.yml" });
    expect(link).toHaveAttribute("href", `${GH}/actions/workflows/release.yml`);
    expect(link).toHaveAttribute("title", `${GH}/actions/workflows/release.yml`);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(container.textContent).toBe("open widgets - release.yml signed in");
  });

  it("leaves a user name out of the address on hover", () => {
    render(<AeLinkedText text="https://github.com@evil.example/o/r" />);
    expect(screen.getByRole("link")).toHaveAttribute("title", "https://evil.example/o/r");
  });

  it("shows a chat's title for its address and opens it in the app", async () => {
    getSessionSlim.mockResolvedValue({ title: "Builder: decks" });
    render(
      <MemoryRouter>
        <AeLinkedText text={`Look at /c/${CHAT}.`} />
        <Where />
      </MemoryRouter>,
    );
    const link = await screen.findByRole("link", { name: "Builder: decks" });
    expect(link).not.toHaveAttribute("target");
    fireEvent.click(link);
    expect(screen.getByTestId("where").textContent).toBe(`/c/${CHAT}`);
  });
});
