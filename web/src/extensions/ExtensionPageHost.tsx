import { useAeLinkHosts } from "@/lib/aeLinkHosts";
import type { ResolvedExtensionPage } from "./types";
import { useRefreshExtensions } from "./ExtensionProvider";
import { ExtensionViewHost } from "./ExtensionViewHost";
import { useAeOpenTarget } from "./services/useAeOpenTarget";
import { useExtensionHostServices } from "./services/useExtensionHostServices";

export function ExtensionPageHost({ resolved }: { resolved: ResolvedExtensionPage }) {
  // Loaded with the page, so the list is there before a click (omnigent-ae patch).
  useAeLinkHosts();
  const refresh = useRefreshExtensions();
  const { methods, events } = useExtensionHostServices(resolved.extension);
  // `?open=<item id>` on the address reaches the page (omnigent-ae patch).
  const opened = useAeOpenTarget(events);
  return (
    <ExtensionViewHost
      extension={resolved.extension}
      page={resolved.page}
      refresh={refresh}
      methods={methods}
      {...opened}
    />
  );
}
