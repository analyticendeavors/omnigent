import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { aeLinkLabel, aeLinkParts } from "@/lib/aeLinkLabel";
import { AeLinkedText } from "./AeLinkedText";

afterEach(cleanup);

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

  it("cuts a very long name and refuses what is not a web link", () => {
    expect(aeLinkLabel(`https://example.com/${"a".repeat(200)}`)).toHaveLength(60);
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
    expect(hrefs("https://en.wikipedia.org/wiki/Star_(glyph).")).toEqual([
      "https://en.wikipedia.org/wiki/Star_(glyph)",
    ]);
  });

  it("keeps a markdown link's own words", () => {
    expect(aeLinkParts(`Read [the notes](${GH}/pull/1) first`)).toEqual([
      { text: "Read " },
      { href: `${GH}/pull/1`, label: "the notes" },
      { text: " first" },
    ]);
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
});
