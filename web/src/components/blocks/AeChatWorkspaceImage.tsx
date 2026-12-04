// A local image an agent names in chat markdown (`![sheet](out/sheet.png)`),
// read through the same workspace filesystem JSON route the FileViewer uses.
// That route never wakes a sleeping sandbox or reconnects a runner, so drawing
// an old transcript starts no compute. `filterChatImages` decides which paths
// reach here.

import { useEffect, useState } from "react";
import { resolveChatFilePath } from "@/hooks/useWorkspaceChangedFiles";
import { fetchFileContent, fileContentToBlob } from "@/hooks/useFileContent";
import { acquireChatImage, type ChatImageResult } from "@/lib/aeChatImageCache";
import { isTempConvId } from "@/lib/tempConversationId";
import {
  useFileViewer,
  useFileViewerConversationId,
  useWorkspacePaths,
} from "@/shell/FileViewerContext";

/** Largest image drawn inline; bigger files show their alt text as a file link. */
export const MAX_CHAT_IMAGE_BYTES = 10 * 1024 * 1024;

// The MIME type comes from the extension `filterChatImages` already checked,
// since the server's guess can be missing (webp on older Pythons).
function rasterType(path: string): string | null {
  const ext = /\.(png|jpe?g|gif|webp)$/i.exec(path)?.[1].toLowerCase();
  if (!ext) return null;
  return `image/${ext === "jpg" ? "jpeg" : ext}`;
}

type ImageState = { kind: "loading" } | ChatImageResult;

// Reads start when the placeholder comes this close to the viewport.
const NEAR_VIEWPORT_MARGIN = "400px";

/** Whether `element` is near the viewport; true at once where there is no observer. */
function useNearViewport(element: Element | null): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    if (!element) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) setNear(true);
      },
      { rootMargin: NEAR_VIEWPORT_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, near]);
  return near;
}

/** Reads the file's bytes into a blob URL; typed from the checked extension. */
async function loadImage(conversationId: string, path: string): Promise<ChatImageResult> {
  const data = await fetchFileContent(conversationId, path);
  if (data.truncated || data.bytes > MAX_CHAT_IMAGE_BYTES) return { kind: "too-large" };
  const type = rasterType(path);
  if (!type) return { kind: "failed" };
  return {
    kind: "ready",
    src: URL.createObjectURL(fileContentToBlob({ ...data, content_type: type })),
  };
}

/** The image's state, reading it through the shared cache once `enabled`. */
function useWorkspaceImage(
  conversationId: string | null,
  path: string | null,
  enabled: boolean,
): ImageState {
  const [state, setState] = useState<ImageState>({ kind: "loading" });
  useEffect(() => {
    setState({ kind: conversationId && path ? "loading" : "failed" });
    if (!conversationId || !path || !enabled) return;
    let cancelled = false;
    const use = acquireChatImage(conversationId, path, () => loadImage(conversationId, path));
    void use.promise.then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
      use.release();
    };
  }, [conversationId, path, enabled]);
  return state;
}

export function AeChatWorkspaceImage({
  path,
  alt,
  title,
}: {
  path: string;
  alt?: string;
  title?: string;
}) {
  const conversationId = useFileViewerConversationId();
  const openFile = useFileViewer();
  const { root, home } = useWorkspacePaths();
  const resolved = resolveChatFilePath(path, root, home)?.path ?? null;
  const sessionId = conversationId && !isTempConvId(conversationId) ? conversationId : null;
  const [placeholder, setPlaceholder] = useState<HTMLSpanElement | null>(null);
  const near = useNearViewport(placeholder);
  const state = useWorkspaceImage(sessionId, resolved, near);
  const [broken, setBroken] = useState<string | null>(null);
  const label = alt || path;
  const open = openFile && resolved ? () => openFile(resolved) : null;

  if (state.kind === "too-large" && open) {
    return (
      <button
        type="button"
        title={path}
        className="cursor-pointer appearance-none border-0 bg-transparent p-0 text-primary underline decoration-dotted underline-offset-2"
        onClick={open}
      >
        {label}
      </button>
    );
  }
  // A fixed-height box while the image waits to load, so scrolling does not jump.
  if (state.kind === "loading") {
    return (
      <span
        ref={setPlaceholder}
        className="my-1 flex h-48 max-w-full items-center rounded-md bg-muted/40 px-3 text-muted-foreground"
        title={path}
      >
        {label}
      </span>
    );
  }
  // Unresolved, missing, unreadable or too large: the alt text, as a refused image shows.
  if (state.kind !== "ready" || broken === state.src) {
    return (
      <span className="text-muted-foreground" title={path}>
        {label}
      </span>
    );
  }

  const image = (
    <img
      src={state.src}
      alt={alt ?? ""}
      title={title ?? path}
      className="my-1 block h-auto max-w-full rounded-md"
      onError={() => setBroken(state.src)}
    />
  );
  if (!open) return image;
  return (
    <button
      type="button"
      aria-label={alt ? `Open image: ${alt}` : `Open image ${path}`}
      className="m-0 inline-flex max-w-full cursor-pointer appearance-none border-0 bg-transparent p-0 leading-none"
      onClick={open}
    >
      {image}
    </button>
  );
}
