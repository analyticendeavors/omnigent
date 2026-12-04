// A local image an agent names in chat markdown (`![sheet](out/sheet.png)`),
// read through the same workspace filesystem JSON route the FileViewer uses.
// That route never wakes a sleeping sandbox or reconnects a runner, so drawing
// an old transcript starts no compute. `filterChatImages` decides which paths
// reach here.

import { useEffect, useState } from "react";
import { resolveChatFilePath } from "@/hooks/useWorkspaceChangedFiles";
import { fetchFileContent, fileContentToBlob } from "@/hooks/useFileContent";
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

type ImageState =
  { kind: "loading" } | { kind: "ready"; src: string } | { kind: "too-large" } | { kind: "failed" };

/** Reads the file's bytes into a blob URL, revoked when the path changes. */
function useWorkspaceImage(conversationId: string | null, path: string | null): ImageState {
  const [state, setState] = useState<ImageState>({ kind: "loading" });
  useEffect(() => {
    setState({ kind: conversationId && path ? "loading" : "failed" });
    if (!conversationId || !path) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchFileContent(conversationId, path)
      .then((data) => {
        if (cancelled) return;
        if (data.truncated || data.bytes > MAX_CHAT_IMAGE_BYTES) {
          setState({ kind: "too-large" });
          return;
        }
        const type = rasterType(path);
        if (!type) {
          setState({ kind: "failed" });
          return;
        }
        objectUrl = URL.createObjectURL(fileContentToBlob({ ...data, content_type: type }));
        setState({ kind: "ready", src: objectUrl });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "failed" });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [conversationId, path]);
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
  const state = useWorkspaceImage(sessionId, resolved);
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
  // Unresolved, loading, missing, unreadable or too large: the alt text, as a refused image shows.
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
