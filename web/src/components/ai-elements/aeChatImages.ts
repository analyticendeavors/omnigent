// Inline images in chat markdown, limited to sources that cannot leak data.
//
// Chat text comes from agents that read outside content, so a remote image URL
// is an exfiltration channel: the browser fetches it the moment it renders.
// Only two kinds of image survive this pass:
//
//   1. A local file the agent names by path (`/abs/x.png`, `out/x.png`,
//      `~/x.png`) with a raster image extension. Its path moves to
//      CHAT_IMAGE_PATH_ATTR and the src is parked on an inert placeholder; the
//      chat renderer loads it through the authenticated, same-origin workspace
//      filesystem route.
//   2. A `data:image/{png,jpeg,gif,webp};base64,` URL.
//
// Every other src is removed, so the harden step blocks the image exactly as
// before. SVG is refused in both forms (it can carry script).

// Attribute carrying the local image path, percent-decoded.
export const CHAT_IMAGE_PATH_ATTR = "data-omnigent-image";
// The same attribute as hast names it once raw HTML is parsed.
const CHAT_IMAGE_PATH_PROPERTY = "dataOmnigentImage";

// A 1x1 transparent GIF. Harden passes data images, so a parked local image
// keeps its <img> through harden; the renderer never shows this src.
export const PARKED_IMAGE_SRC =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const LOCAL_IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp)$/i;
// Case-sensitive, as harden's own `data:image/` check is.
const DATA_IMAGE_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]*$/;
// Anything a URL parser could read as a scheme, host or query: a colon,
// whitespace or control characters (parsers drop tabs inside a scheme),
// backslashes, `?` or `#`. The decoded path may hold plain spaces but no `%`,
// so a double-encoded name (`%252e`) is refused rather than decoded twice.
const NON_LOCAL_RAW = /[:?#%\\\s\u0000-\u001f\u007f]/;
const NON_LOCAL_DECODED = /[:?#%\\\u0000-\u001f\u007f]/;

interface HastElement {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastElement[];
}

/** The decoded local image path `src` names, or null when it is not one. */
export function localChatImagePath(src: string): string | null {
  if (!src || NON_LOCAL_RAW.test(src.replace(/%[0-9A-Fa-f]{2}/g, ""))) return null;
  let path: string;
  try {
    path = decodeURIComponent(src);
  } catch {
    return null;
  }
  if (NON_LOCAL_DECODED.test(path) || path.startsWith("//")) return null;
  if (path.split("/").some((segment) => segment === "..")) return null;
  return LOCAL_IMAGE_EXTENSION.test(path) ? path : null;
}

/** Whether `src` is an allowed inline raster data image. */
export function isAllowedDataImage(src: string): boolean {
  return DATA_IMAGE_URL.test(src);
}

/**
 * Rehype pass, run after sanitize and before harden: parks allowed local image
 * paths, keeps allowed data images, and strips every other image src.
 */
export function filterChatImages() {
  return (tree: HastElement) => {
    visit(tree, (node) => {
      if (node.tagName !== "img") return;
      const props = { ...node.properties };
      const src = props.src;
      delete props[CHAT_IMAGE_PATH_ATTR];
      delete props[CHAT_IMAGE_PATH_PROPERTY];
      if (typeof src === "string" && isAllowedDataImage(src)) {
        node.properties = props;
        return;
      }
      const path = typeof src === "string" ? localChatImagePath(src) : null;
      if (path) {
        node.properties = { ...props, src: PARKED_IMAGE_SRC, [CHAT_IMAGE_PATH_ATTR]: path };
        return;
      }
      delete props.src;
      node.properties = props;
    });
  };
}

/** Sanitize schema that also lets `data:` image srcs reach the filter pass. */
export function withDataImageSrc<T extends { protocols?: Record<string, unknown> }>(schema: T): T {
  const src = schema.protocols?.src;
  const protocols = Array.isArray(src) ? src : [];
  return { ...schema, protocols: { ...schema.protocols, src: [...protocols, "data"] } };
}

function visit(node: HastElement, visitor: (node: HastElement) => void): void {
  if (node.type === "element") visitor(node);
  for (const child of node.children ?? []) visit(child, visitor);
}
