// A local image an agent names in chat markdown (`![sheet](out/sheet.png)`),
// loaded through the same authenticated workspace filesystem route the
// FileViewer uses. `filterChatImages` decides which paths reach here.

import { useEffect, useState } from "react";
import { resolveChatFilePath } from "@/hooks/useWorkspaceChangedFiles";
import { workspaceFileUrl } from "@/hooks/useFileContent";
import { withBasePath } from "@/lib/basePath";
import { isDatabricksWorkspace } from "@/lib/host";
import { authenticatedFetch } from "@/lib/identity";
import { isAndroidShell, isIOSShell } from "@/lib/nativeBridge";
import { isTempConvId } from "@/lib/tempConversationId";
import {
  useFileViewer,
  useFileViewerConversationId,
  useWorkspacePaths,
} from "@/shell/FileViewerContext";

/** Whether a plain same-origin <img> request carries the viewer's identity. */
function loadsDirectly(): boolean {
  return !isDatabricksWorkspace() && !isIOSShell() && !isAndroidShell();
}

/**
 * The src to show for a workspace file URL. A browser loads the raw file route
 * directly (the session cookie rides along); the managed embed and the mobile
 * shells fetch the bytes with their auth headers and show a blob URL.
 */
function useImageSrc(url: string | null): string | null {
  const direct = loadsDirectly();
  const [blobSrc, setBlobSrc] = useState<string | null>(null);
  useEffect(() => {
    setBlobSrc(null);
    if (!url || direct) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void authenticatedFetch(url)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, direct]);
  if (!url) return null;
  return direct ? withBasePath(url) : blobSrc;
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
  const url =
    conversationId && !isTempConvId(conversationId) && resolved
      ? workspaceFileUrl(conversationId, resolved, { download: "true" })
      : null;
  const src = useImageSrc(url);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // Unresolved, still loading or failed: keep the alt text, as a refused image does.
  if (!src || failedSrc === src) {
    return (
      <span className="text-muted-foreground" title={path}>
        {alt || path}
      </span>
    );
  }

  const image = (
    <img
      src={src}
      alt={alt ?? ""}
      title={title ?? path}
      loading="lazy"
      className="my-1 block h-auto max-w-full rounded-md"
      onError={() => setFailedSrc(src)}
    />
  );
  if (!openFile || !resolved) return image;
  return (
    <button
      type="button"
      aria-label={alt ? `Open image: ${alt}` : `Open image ${path}`}
      className="m-0 inline-flex max-w-full cursor-pointer appearance-none border-0 bg-transparent p-0 leading-none"
      onClick={() => openFile(resolved)}
    >
      {image}
    </button>
  );
}
