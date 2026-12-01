import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { AeProgressTrack } from "./AeProgressTrack";
import {
  AE_PROGRESS_CHILD_SAMPLE,
  AE_PROGRESS_NEEDS_YOU_SAMPLE,
  AE_PROGRESS_NO_RECORD_SAMPLE,
  AE_PROGRESS_SAMPLE,
  AE_PROGRESS_SAMPLE_NOW_MS,
  AE_PROGRESS_TOMORROW_SAMPLE,
  AE_PROGRESS_TWELVE_SAMPLE,
  AE_PROGRESS_UNKNOWN_SAMPLE,
  AE_PROGRESS_WAIT_AHEAD_SAMPLE,
} from "./aeProgressSample";

/** Answers the progress route from the sample, and pins the clock to its 1:55 PM. */
function Frame({ answer, open }: { answer: object; open: boolean }) {
  const [real] = useState(() => {
    const saved = { fetch: window.fetch, now: Date.now };
    Date.now = () => AE_PROGRESS_SAMPLE_NOW_MS;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes("/progress")) return saved.fetch(input, init);
      return Response.json(url.includes("conv_builder") ? AE_PROGRESS_CHILD_SAMPLE : answer);
    };
    return saved;
  });
  useEffect(
    () => () => {
      window.fetch = real.fetch;
      Date.now = real.now;
    },
    [real],
  );
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className="flex h-[900px] w-[min(768px,100vw-3rem)] flex-col justify-end">
        {/* The sheet's "Open chat" links need a router. */}
        <MemoryRouter>
          <AeProgressTrack sessionId="conv_progress_story" defaultOpen={open} />
        </MemoryRouter>
        <div className="mx-3 rounded-2xl border border-border bg-card px-3 pt-3 pb-8 text-sm text-muted-foreground">
          Send a follow-up
        </div>
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "AE/Progress track",
  component: Frame,
  args: { answer: AE_PROGRESS_SAMPLE, open: false },
} satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Track: Story = {};
export const Sheet: Story = { args: { open: true } };
export const UnknownTrack: Story = { args: { answer: AE_PROGRESS_UNKNOWN_SAMPLE } };
export const UnknownSheet: Story = { args: { answer: AE_PROGRESS_UNKNOWN_SAMPLE, open: true } };
export const NoRecordTrack: Story = { args: { answer: AE_PROGRESS_NO_RECORD_SAMPLE } };
export const NoRecordSheet: Story = { args: { answer: AE_PROGRESS_NO_RECORD_SAMPLE, open: true } };
export const TwelveStepsTrack: Story = { args: { answer: AE_PROGRESS_TWELVE_SAMPLE } };
export const TwelveStepsSheet: Story = { args: { answer: AE_PROGRESS_TWELVE_SAMPLE, open: true } };
export const TomorrowTrack: Story = { args: { answer: AE_PROGRESS_TOMORROW_SAMPLE } };
export const WaitAheadSheet: Story = {
  args: { answer: AE_PROGRESS_WAIT_AHEAD_SAMPLE, open: true },
};
export const NeedsYouSheet: Story = { args: { answer: AE_PROGRESS_NEEDS_YOU_SAMPLE, open: true } };
