import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { AeActionDock } from "@/components/AeActionDock";
import { AeWaitingInbox } from "@/components/aeProgress/AeWaitingInbox";
import { ComposerWorkspaceBar } from "@/components/composer/ComposerControls";
import { aeReadWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { useChatStore } from "@/store/chatStore";
import { AeSecretCards } from "./AeSecretCard";
import {
  AE_SECRET_SAMPLE_ASKED_AT,
  AE_SECRET_SAMPLE_SESSION as SESSION,
  aeSecretSample,
  aeSecretSampleItem,
} from "./aeSecretSample";

interface FrameProps {
  /** One entry per request: what differs from the sample. */
  requests: Record<string, unknown>[];
  /** What the agent says after the card. */
  after?: string;
  /** The server's answer to Save; it stays away when left out, so the card reads Saving. */
  refuse?: { status: number; code: string; message: string };
}

const NOW_MS = AE_SECRET_SAMPLE_ASKED_AT * 1000;

/** The end of a chat: the agent's words, the card, and the dock over the composer. */
function Frame({ requests, after, refuse }: FrameProps) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    // The story's clock starts at the time the sample was asked and runs on from there.
    const started = saved.now();
    Date.now = () => NOW_MS + saved.now() - started;
    const rows = requests.map(aeSecretSample);
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/secret-requests")) return Response.json({ on: true, requests: rows });
      if (url.endsWith("/save")) {
        if (!refuse) return new Promise<Response>(() => {});
        const { status, code, message } = refuse;
        return Response.json({ error: { code, message } }, { status });
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved.fetch(input, init);
    };
    useChatStore.setState({
      conversationId: SESSION,
      blocks: [],
      sessionHarness: "claude-native",
    });
    return saved;
  });
  useEffect(
    () => () => {
      window.fetch = real.fetch;
      Date.now = real.now;
      useChatStore.setState({ conversationId: null, blocks: [], sessionHarness: null });
    },
    [real],
  );
  const [client] = useState(() => {
    const made = new QueryClient();
    const open = requests.map(aeSecretSample).filter((row) => row.state === "open");
    // In the app the sidebar reads this list and the dock follows it.
    made.setQueryData(
      AE_WAITING_QUERY_KEY,
      aeReadWaitingList({
        items: open.map((row) =>
          aeSecretSampleItem({ id: `secret:${String(row.id)}`, text: `Paste ${String(row.name)}` }),
        ),
        counts: { secret: open.length },
        counts_by_session: { [SESSION]: open.length },
        counts_by_family: { [SESSION]: open.length },
      }),
    );
    return made;
  });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <div className="-mx-2 flex flex-col gap-3.5 text-sm" data-testid="ae-secret-story">
          <p>
            SmartLead turned off the old API key, so the health, pipeline and response sync
            workflows all fail. They need the new key from SmartLead: Settings, then API Key.
          </p>
          <AeSecretCards sessionId={SESSION} />
          {after && <p>{after}</p>}
          <div className="pt-1">
            <ComposerWorkspaceBar data-testid="composer-workspace-controls">
              <span className="flex-1" />
              <AeActionDock sessionId={SESSION} />
            </ComposerWorkspaceBar>
            <textarea
              aria-label="Composer"
              placeholder="Send a follow-up"
              className="relative block h-20 w-full rounded-2xl border border-border bg-card px-3 pt-3 text-sm"
            />
          </div>
        </div>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const ended = (state: string) => [{ state, ended_at: NOW_MS / 1000 }];

const meta = { title: "AE/Secret request", component: Frame } satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Paste some words, then press Replace twice: the red second tap, then Saving. */
export const Replacing: Story = { args: { requests: [{}] } };
export const NewKey: Story = { args: { requests: [{ replaces: null }] } };
export const Refused: Story = {
  args: {
    requests: [{ replaces: null }],
    refuse: {
      status: 422,
      code: "value_refused",
      message: "That looks like a private key, which is never stored this way.",
    },
  },
};
export const VaultAway: Story = {
  args: {
    requests: [{ replaces: null }],
    refuse: {
      status: 503,
      code: "not_reachable",
      message: "The vault could not be reached; nothing was written. Try again.",
    },
  },
};
export const Saving: Story = { args: { requests: [{ state: "saving" }] } };
export const Stored: Story = {
  args: {
    requests: ended("stored"),
    after: "The new key is stored. Starting the three workflows again now.",
  },
};
export const Declined: Story = { args: { requests: ended("declined") } };
export const Expired: Story = { args: { requests: ended("expired") } };
export const Unknown: Story = { args: { requests: ended("unknown") } };
export const Several: Story = {
  args: {
    requests: [
      { id: "req-sample-2", name: "weather-feed-token", replaces: null, asked_at: NOW_MS / 1000 },
      { asked_at: NOW_MS / 1000 - 600 },
    ],
  },
};
/** The longest name the vault takes, 127 characters. */
export const LongName: Story = {
  args: { requests: [{ name: `${"long-secret-name-".repeat(8)}x`.slice(0, 127) }] },
};

/** The waiting list's rows: this chat's own request, and another chat's. */
export const WaitingList: Story = {
  args: { requests: [] },
  render: () => (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AeWaitingInbox
          items={[
            aeSecretSampleItem(),
            aeSecretSampleItem({
              id: "secret:req-sample-2",
              text: "Paste weather-feed-token",
              session_id: "conv_other",
              session_title: "Weather feed",
            }),
          ]}
          sessionId={SESSION}
          nowMs={NOW_MS}
        />
      </MemoryRouter>
    </QueryClientProvider>
  ),
};
