// Which image srcs chat markdown may render. A remote image URL leaks data the
// moment the browser fetches it, so only local raster files and raster data
// URLs survive; every other src is stripped and harden blocks the image.

import { describe, expect, it } from "vitest";
import {
  CHAT_IMAGE_PATH_ATTR,
  filterChatImages,
  PARKED_IMAGE_SRC,
  withDataImageSrc,
} from "./aeChatImages";

interface TestNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: TestNode[];
}

/** Runs the filter over a one-image tree and returns that image's properties. */
function filterSrc(src: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const node: TestNode = {
    type: "element",
    tagName: "img",
    properties: { src, alt: "sheet", ...extra },
    children: [],
  };
  filterChatImages()({ type: "root", children: [node] });
  return node.properties ?? {};
}

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("filterChatImages", () => {
  it.each([
    ["/home/u/Videos/x/sheet.png", "/home/u/Videos/x/sheet.png"],
    ["out/render.JPG", "out/render.JPG"],
    ["~/shots/a.webp", "~/shots/a.webp"],
    ["out/My%20Shot.gif", "out/My Shot.gif"],
  ])("parks the local image path %s", (src, path) => {
    const props = filterSrc(src);
    expect(props.src).toBe(PARKED_IMAGE_SRC);
    expect(props[CHAT_IMAGE_PATH_ATTR]).toBe(path);
    expect(props.alt).toBe("sheet");
  });

  it.each(["png", "jpeg", "gif", "webp"])("keeps a base64 %s data URL", (type) => {
    const src = `data:image/${type};base64,AAAA`;
    expect(filterSrc(src)).toEqual({ src, alt: "sheet" });
    expect(filterSrc(PNG).src).toBe(PNG);
  });

  it.each([
    "https://attacker.example/pixel.png",
    "http://localhost:8000/x.png",
    "//attacker.example/pixel.png",
    "\\\\attacker.example\\pixel.png",
    "javascript:alert(1)//x.png",
    "file:///home/u/x.png",
    "out/diagram.svg",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:text/html;base64,PGgxPg==",
    "data:image/png,rawbytes",
    "out/notes.md",
    "out/x.png?q=secret",
    "out/x.png#frag",
    "../outside/x.png",
    "out/%2E%2E/x.png",
    "out\\x.png",
    "out%5Cx.png",
    "DATA:image/png;base64,AAAA",
    "Data:image/png;base64,AAAA",
    "data:IMAGE/png;base64,AAAA",
    "data:image/png;base64,AA AA",
    "HTTPS://attacker.example/pixel.png",
    "hTtPs://attacker.example/pixel.png",
    "out/%252e%252e/x.png",
    " https://attacker.example/pixel.png",
    "\thttps://attacker.example/pixel.png",
    "ht\ttps://attacker.example/pixel.png",
    "https\t://attacker.example/pixel.png",
    "%20https://attacker.example/pixel.png",
    "out/x%3A.png",
  ])("refuses %s and keeps the alt text", (src) => {
    const props = filterSrc(src);
    expect(props.src).toBeUndefined();
    expect(props[CHAT_IMAGE_PATH_ATTR]).toBeUndefined();
    expect(props.alt).toBe("sheet");
  });

  it.each(["https://attacker.example/x.png", "data:image/png;base64,AAAA"])(
    "never turns a planted hast marker into a workspace image (%s)",
    (src) => {
      const props = filterSrc(src, { dataOmnigentImage: "/home/u/ws/x.png" });
      expect(props.dataOmnigentImage).toBeUndefined();
      expect(props[CHAT_IMAGE_PATH_ATTR]).toBeUndefined();
      expect(props.src === undefined || props.src === src).toBe(true);
    },
  );

  it("drops a marker the markdown author supplied", () => {
    const props = filterSrc("https://attacker.example/x.png", {
      [CHAT_IMAGE_PATH_ATTR]: "/etc/x.png",
    });
    expect(props[CHAT_IMAGE_PATH_ATTR]).toBeUndefined();
    expect(props.src).toBeUndefined();
  });
});

describe("withDataImageSrc", () => {
  it("adds data to the src protocols and leaves href alone", () => {
    const schema = withDataImageSrc({ protocols: { src: ["http", "https"], href: ["https"] } });
    expect(schema.protocols).toEqual({ src: ["http", "https", "data"], href: ["https"] });
  });
});
