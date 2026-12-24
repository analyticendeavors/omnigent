import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { useChatStore } from "@/store/chatStore";
import { AeAccessCards } from "./AeAccessCard";
import {
  AE_ACCESS_SAMPLE_NOW as NOW,
  AE_ACCESS_SAMPLE_SESSION as SESSION,
  aeAccessSample,
  aeAccessSampleWindow,
} from "./aeAccessSample";

interface FrameProps {
  rows: Record<string, unknown>[];
  /** The server's answer to a press; it stays away when left out, so the buttons stay disabled. */
  refuse?: { status: number; code: string; message: string };
}

function Frame({ rows, refuse }: FrameProps) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    // The story's clock starts at the time the sample was asked and runs on from there.
    const started = saved.now();
    Date.now = () => NOW * 1000 + saved.now() - started;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/access-requests")) return Response.json({ on: true, requests: rows });
      if (url.includes("/access-requests/")) {
        if (!refuse) return new Promise<Response>(() => {});
        const { status, code, message } = refuse;
        return Response.json({ error: { code, message } }, { status });
      }
      return url.includes("/v1/") ? new Response("{}", { status: 404 }) : saved.fetch(input, init);
    };
    useChatStore.setState({ conversationId: SESSION, blocks: [], sessionHarness: "claude-native" });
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
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className="flex flex-col gap-3.5 text-sm" data-testid="ae-access-story">
        <AeAccessCards sessionId={SESSION} />
      </div>
    </QueryClientProvider>
  );
}

const meta = { title: "AE/Access request", component: Frame } satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

const ended = (state: string, over: Record<string, unknown> = {}) => ({
  state,
  ended_at: NOW,
  ...over,
});

export const StoreKey: Story = { args: { rows: [aeAccessSample("store_key")] } };
export const SetLimit: Story = { args: { rows: [aeAccessSample("set_limit")] } };
export const LimitNotSet: Story = {
  args: { rows: [aeAccessSample("set_limit", { old_value: null })] },
};
export const Restart: Story = { args: { rows: [aeAccessSample("restart")] } };
export const Refused: Story = {
  args: {
    rows: [aeAccessSample("store_key")],
    refuse: {
      status: 503,
      code: "azure_down",
      message: "Azure did not answer, so nothing was changed. Try again in a minute.",
    },
  },
};
export const Running: Story = {
  args: { rows: [aeAccessSample("store_key", { state: "running" })] },
};
export const Active: Story = {
  args: { rows: [aeAccessSample("restart", { state: "active", window: aeAccessSampleWindow() })] },
};
export const Closing: Story = {
  args: {
    rows: [
      aeAccessSample("restart", {
        state: "active",
        window: aeAccessSampleWindow({ expires_at: NOW - 1 }),
      }),
    ],
  },
};
export const Done: Story = { args: { rows: [aeAccessSample("store_key", ended("done"))] } };
export const Partial: Story = {
  args: {
    rows: [
      aeAccessSample(
        "store_key",
        ended("partial", {
          steps: ["stored", "reloaded"],
          error: "The restart was refused, so the app may still use the old key.",
        }),
      ),
    ],
  },
};
export const Failed: Story = {
  args: {
    rows: [
      aeAccessSample(
        "set_limit",
        ended("failed", { error: "The limit changed since you were asked." }),
      ),
    ],
  },
};
export const Unknown: Story = { args: { rows: [aeAccessSample("store_key", ended("unknown"))] } };
export const Declined: Story = { args: { rows: [aeAccessSample("restart", ended("declined"))] } };
export const Expired: Story = { args: { rows: [aeAccessSample("set_limit", ended("expired"))] } };
export const Ended: Story = {
  args: {
    rows: [
      aeAccessSample(
        "restart",
        ended("ended", {
          window: aeAccessSampleWindow({ opened_at: NOW - 840, ended_at: NOW, restarts: 2 }),
        }),
      ),
    ],
  },
};
/** The longest names, and a reason that is cut. */
export const LongWords: Story = {
  args: {
    rows: [
      aeAccessSample("store_key", {
        secret: `${"long-secret-name-".repeat(8)}x`.slice(0, 127),
        reason: "The website still uses the old key and its nightly report fails. ".repeat(8),
      }),
    ],
  },
};
