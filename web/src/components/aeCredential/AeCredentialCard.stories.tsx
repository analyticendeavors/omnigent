import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useEffect, useState } from "react";
import { aeCredentialRequestOf } from "@/lib/aeCredentialRequest";
import { AeCredentialCards, AeCredentialEndedRow } from "./AeCredentialCard";

const SESSION = "conv-cred-story";
const LEFT_MS = (9 * 60 + 42) * 1000 + 500;

function sample(over: Record<string, unknown> = {}) {
  return {
    request_id: "req-7d0e5b61a43f9a2c",
    ref: "3f9a2c",
    title: "create-release on github / analyticendeavors",
    reason:
      "Tag the merged broker host so the release job builds it. Release notes are drafted in this chat.",
    state: "waiting",
    expires_at: new Date(Date.now() + LEFT_MS).toISOString(),
    ...over,
  };
}

/** A slice of the chat around the card, as the mockup draws it. */
function Chat({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3.5 p-4 text-sm">
      <div>
        I need to publish the release tag. That uses the saved GitHub release key, so I filed a
        request with the broker instead of asking you for it.
      </div>
      {children}
      <div className="text-muted-foreground">Waiting for the result line before I go on.</div>
    </div>
  );
}

/** The end of a chat with requests read from a faked box route; `then` is what every read
 *  after the first answers, so a story can show a request ending while the chat is open. */
function Frame({
  requests,
  then,
}: {
  requests: Record<string, unknown>[];
  then?: Record<string, unknown>[];
}) {
  const [real] = useState(() => {
    const saved = window.fetch;
    let reads = 0;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/credential-requests")) {
        reads += 1;
        return Response.json({ on: true, requests: reads > 1 && then ? then : requests });
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved(input, init);
    };
    window.localStorage.removeItem("ae.credentialHidden");
    return saved;
  });
  useEffect(
    () => () => {
      window.fetch = real;
    },
    [real],
  );
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Chat>
        <AeCredentialCards sessionId={SESSION} />
      </Chat>
    </QueryClientProvider>
  );
}

const meta = {
  title: "AE/Credential request card",
  component: Frame,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Frame>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = { args: { requests: [sample()] } };
export const WaitingNoReason: Story = { args: { requests: [sample({ reason: "" })] } };
export const Running: Story = { args: { requests: [sample({ state: "running" })] } };
/** Waiting, then done at the next read (5 seconds). */
export const EndsWhileOpen: Story = {
  args: { requests: [sample()], then: [sample({ state: "done" })] },
};

/** Every way a request can end, as the quiet rows a chat shows once it ends while open. */
export const Ended: Story = {
  args: { requests: [] },
  render: () => (
    <Chat>
      {["done", "declined", "expired", "failed", "unknown", "void"].map((state) => {
        const request = aeCredentialRequestOf(sample({ state }));
        return request ? <AeCredentialEndedRow key={state} request={request} /> : null;
      })}
    </Chat>
  ),
};
