import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { useChatStore } from "@/store/chatStore";
import { AeCredentialCards } from "./AeCredentialCard";

const SESSION = "conv-cred-story";
const key = (id: string, label: string, ready = true) => ({
  id,
  label,
  ready,
  unready_reason: ready ? null : "live provider not provisioned",
});
const MAIN = key("fb-main", "FreshBooks billing token");

function sample(over: Record<string, unknown>) {
  return {
    id: "req-story",
    service: "FreshBooks",
    account: "Analytic Endeavors billing",
    operation: "Create time entry",
    reason: "Log 3.5 hours to the dashboard rebuild project, as asked.",
    state: "open",
    match: { status: "matched", credential_id: "fb-main", candidates: ["fb-main"] },
    credentials: [MAIN],
    ...over,
  };
}

/** The end of a chat with one request; Approve answers done after a moment. */
function Frame({ request }: { request: Record<string, unknown> }) {
  const [real] = useState(() => {
    const saved = window.fetch;
    let row = sample(request);
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/credential-requests")) return Response.json({ on: true, requests: [row] });
      if (url.endsWith("/approve")) {
        row = { ...row, state: "executing" };
        await new Promise((done) => {
          setTimeout(done, 1500);
        });
        row = { ...row, state: "done" };
        return Response.json(row);
      }
      if (url.endsWith("/decline")) {
        row = { ...row, state: "declined" };
        return Response.json(row);
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved(input, init);
    };
    useChatStore.setState({ conversationId: SESSION, blocks: [], sessionHarness: "claude-native" });
    return saved;
  });
  useEffect(
    () => () => {
      window.fetch = real;
      useChatStore.setState({ conversationId: null, blocks: [], sessionHarness: null });
    },
    [real],
  );
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4 text-sm">
        <div className="self-end rounded-xl bg-muted px-3.5 py-2.5">
          Log yesterday's 3.5 hours for the dashboard rebuild to FreshBooks.
        </div>
        <div className="text-muted-foreground">
          I need to write one time entry in FreshBooks. Asking for your approval.
        </div>
        <AeCredentialCards sessionId={SESSION} />
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "AE/Credential approval card",
  component: Frame,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Frame>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Matched: Story = { args: { request: {} } };
export const Ambiguous: Story = {
  args: {
    request: {
      match: { status: "ambiguous", credential_id: null, candidates: ["fb-long", "fb-backup"] },
      credentials: [
        key(
          "fb-long",
          "Analytic Endeavors billing, main company account used for client invoices and time entries since 2021",
        ),
        key("fb-backup", "FreshBooks billing token (backup)"),
      ],
    },
  },
};
export const Missing: Story = {
  args: {
    request: { match: { status: "missing", credential_id: null, candidates: [] }, credentials: [] },
  },
};
export const NotSetUp: Story = {
  args: { request: { credentials: [key("fb-main", "FreshBooks billing token", false)] } },
};
export const Running: Story = { args: { request: { state: "executing" } } };
