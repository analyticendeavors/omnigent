import { useAeLinkHosts } from "@/lib/aeLinkHosts";
import type { ResolvedExtensionPage } from "./types";
import { useRefreshExtensions } from "./ExtensionProvider";
import { ExtensionViewHost } from "./ExtensionViewHost";
import { useExtensionHostServices } from "./services/useExtensionHostServices";

export function ExtensionPageHost({ resolved }: { resolved: ResolvedExtensionPage }) {
  // Loaded with the page, so the list is there before a click (omnigent-ae patch).
  useAeLinkHosts();
  const refresh = useRefreshExtensions();
  const { methods, events } = useExtensionHostServices(resolved.extension);
  return (
    <ExtensionViewHost
      extension={resolved.extension}
      page={resolved.page}
      refresh={refresh}
      methods={methods}
      events={events}
    />
  );
}
