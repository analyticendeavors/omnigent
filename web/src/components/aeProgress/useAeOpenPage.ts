// Where "Open page" goes (omnigent-ae, 2026-12-10). On the chat the page belongs to, only the
// search params would change, which the shell does not read again, so the page opens through
// the file viewer, as a chat citation does. Another chat is a navigation.

import { useNavigate } from "@/lib/routing";
import { useFileViewer, useFileViewerConversationId } from "@/shell/FileViewerContext";

export function useAeOpenPage(): (sessionId: string, page: string) => void {
  const navigate = useNavigate();
  const openFile = useFileViewer();
  const here = useFileViewerConversationId();
  return (sessionId, page) => {
    if (openFile && here === sessionId) openFile(page);
    else navigate(`/c/${encodeURIComponent(sessionId)}?file=${encodeURIComponent(page)}`);
  };
}
