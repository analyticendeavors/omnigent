import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
vi.mock("@/lib/routing", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { AeFixConflicts } from "./AeFixConflicts";
import { AeFixingRow } from "./AeFixingRow";
import { AE_FIX_HOLD_MS, aeResetFixMarks } from "@/lib/aeConflictFix";
import {
  AE_WAITING_QUERY_KEY,
  aeResetWaitingTag,
  fetchAeWaiting,
  useAeWaitingShown,
  type AeWaitingItem,
  type AeWaitingList,
} from "@/lib/aeWaitingCards";
import { aeConflictItemFor } from "@/lib/aeWaitingInbox";
import { useChatStore } from "@/store/chatStore";

const URL = "https://github.com/o/r/pull/5";
const NOW = new Date("2026-12-10T12:00:00Z").getTime();

function withClient(node: ReactNode, client = new QueryClient()) {
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

beforeEach(() => {
  fetchMock.mockReset();
  aeResetFixMarks();
  aeResetWaitingTag();
});
afterEach(() => vi.useRealTimers());

describe("Fix conflicts once sent", () => {
  it("says where the line went while the fix is the chat's, and turns back only when it is not", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const props = {
      sessionId: "s1",
      prUrl: URL,
      sentAt: (NOW - 10 * 60_000) / 1000,
      nowMs: NOW,
      sentTo: "conv_b",
      sentToTitle: "Builder",
    };
    const view = render(withClient(<AeFixConflicts {...props} fixing />));
    const chip = screen.getByTestId("ae-fix-conflicts");
    expect(chip).toHaveAttribute("aria-disabled", "true");
    expect(chip).toHaveTextContent(/^Sent to Builder/);
    expect(within(chip).getByRole("link", { name: "Builder" })).toHaveAttribute(
      "href",
      "/c/conv_b",
    );
    // Ten minutes on, past the old 5 minute cooldown, it is still the chat's.
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sent to Builder/);
    view.rerender(withClient(<AeFixConflicts {...props} fixing={false} />));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent("Ask again");
    expect(screen.getByTestId("ae-fix-conflicts")).toBeEnabled();
    expect(screen.getByTestId("ae-fix-conflicts-again")).toHaveTextContent(
      /^Fix sent .* did not clear it$/,
    );
  });
});

describe("Fix conflicts in the chat it goes to", () => {
  const sent = { sessionId: "conv_b", prUrl: URL, nowMs: NOW, sentAt: NOW / 1000, fixing: true };
  afterEach(() => useChatStore.setState({ conversationId: null, queuedMessages: [] }));

  it("names no chat there, only the time", () => {
    useChatStore.setState({ conversationId: "conv_b" });
    const item = { ...CONFLICT, fixing: true, fix_sent_at: NOW / 1000, fix_sent_to: "conv_b" };
    render(
      withClient(
        <>
          <AeFixConflicts {...sent} sentTo="conv_b" sentToTitle="Builder" />
          <AeFixingRow item={{ ...item, fix_sent_to_title: "Builder" }} nowMs={NOW} />
        </>,
      ),
    );
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sent \d/);
    expect(screen.getByTestId("ae-fixing-row")).toHaveTextContent(
      /fix sent [^,]*\d [AP]M, working$/,
    );
    expect(screen.queryByText("Builder")).toBeNull();
  });

  it("asks nothing again while its line waits, past the time the server counts it as sent", () => {
    const text = `Fix conflicts: PR #5 (o/r) conflicts with main. ${URL} Merge main into its branch.`;
    useChatStore.setState({ queuedMessages: [{ queueId: "q", text, conversationId: "conv_b" }] });
    render(withClient(<AeFixConflicts {...sent} fixing={false} />));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sending$/);
    act(() => useChatStore.setState({ queuedMessages: [] }));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Ask again$/);
  });

  it("reads Sending while its line still waits in the queue", () => {
    const text = `Fix conflicts: PR #5 (o/r) conflicts with main. ${URL} Merge main into its branch.`;
    const line = { queueId: "q", text, conversationId: "conv_b" };
    useChatStore.setState({ queuedMessages: [line] });
    const item = { ...CONFLICT, fixing: true, fix_sent_at: NOW / 1000, fix_sent_to: "conv_b" };
    render(
      withClient(
        <>
          <AeFixConflicts {...sent} sentTo="conv_b" sentToTitle="Builder" />
          <AeFixingRow item={item} nowMs={NOW} />
        </>,
      ),
    );
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sending$/);
    const row = screen.getByTestId("ae-fixing-row");
    expect(row).toHaveTextContent(/^PR #5 conflict: fix goes once the chat is free$/);
    act(() => useChatStore.setState({ queuedMessages: [{ ...line, requiresRetry: true }] }));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Not sent$/);
    act(() => useChatStore.setState({ queuedMessages: [] }));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sent to Builder/);
    expect(row).toHaveTextContent(/fix sent .*, working$/);
  });
});

const CONFLICT: AeWaitingItem = {
  id: "conflict:o/r#5",
  kind: "conflict",
  text: "PR #5 (o/r) conflicts with main: Widget",
  choices: [],
  pictures: [],
  session_id: "conv_b",
  session_title: "Builder",
  asked_at: 1,
  url: URL,
  can_fix: true,
  fix_sent_at: null,
} as AeWaitingItem;

const LIST: AeWaitingList = {
  items: [CONFLICT],
  queued: [],
  counts: { conflict: 1 },
  total: 1,
  degraded: [],
  replaced: [],
  counts_by_session: { conv_b: 1 },
  counts_by_family: { conv_b: 1 },
};

function Row({ testId }: { testId: string }) {
  const item = aeConflictItemFor(useAeWaitingShown(), URL);
  if (!item?.session_id) return null;
  return (
    <div data-testid={testId}>
      <AeFixConflicts
        sessionId={item.session_id}
        prUrl={URL}
        sentAt={item.fix_sent_at}
        nowMs={Date.now()}
        fixing={Boolean(item.fixing)}
        sentTo={item.fix_sent_to}
        sentToTitle={item.fix_sent_to_title}
      />
    </div>
  );
}

describe("Fix conflicts on every surface at once", () => {
  it("a click marks the shared list, and a read that started before it does not undo the mark", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(AE_WAITING_QUERY_KEY, LIST);
    let answerRead: (value: unknown) => void = () => {};
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/v1/ae/cards/waiting") {
        return new Promise((done) => {
          answerRead = done;
        });
      }
      if (path === "/v1/ae/prs/fix-conflicts") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            message: "Fix conflicts: merge main in.",
            session_id: "conv_b",
            session_title: "Builder",
            sent_at: Date.now() / 1000,
          }),
        };
      }
      if (init?.method === "POST") {
        return { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
      }
      throw new Error(`unexpected ${path}`);
    });
    render(
      withClient(
        <>
          <Row testId="dock" />
          <Row testId="timeline" />
        </>,
        client,
      ),
    );
    // A poll on its way, from before the click.
    const before = fetchAeWaiting();
    await act(async () => {});
    fireEvent.click(within(screen.getByTestId("dock")).getByTestId("ae-fix-conflicts"));
    await act(async () => {});
    const other = within(screen.getByTestId("timeline")).getByTestId("ae-fix-conflicts");
    expect(other).toHaveTextContent(/^Sent to Builder/);
    expect(client.getQueryData<AeWaitingList>(AE_WAITING_QUERY_KEY)).toMatchObject({
      total: 0,
      counts: { conflict: 0 },
      counts_by_session: {},
    });
    answerRead({ ok: true, status: 200, headers: new Headers(), json: async () => LIST });
    const read = await before;
    await act(async () => {
      client.setQueryData(AE_WAITING_QUERY_KEY, read);
    });
    expect(read.items[0]).toMatchObject({ fixing: true, fix_sent_to: "conv_b" });
    expect(
      within(screen.getByTestId("timeline")).getByTestId("ae-fix-conflicts"),
    ).toHaveTextContent(/^Sent to Builder/);
  });
});

describe("a long chat name", () => {
  const props = {
    sessionId: "s1",
    prUrl: URL,
    sentAt: NOW / 1000,
    nowMs: NOW,
    sentTo: "conv_b",
    sentToTitle: "A chat whose name is much longer than any phone is wide",
    fixing: true,
  };

  it("is cut inside its button, with the whole of it in the tooltip", () => {
    render(withClient(<AeFixConflicts {...props} />));
    const chip = screen.getByTestId("ae-fix-conflicts");
    expect(chip).toHaveClass("min-w-0", "shrink");
    expect(chip).not.toHaveClass("shrink-0");
    expect(chip.title).toMatch(/^Sent to A chat whose name .* wide /);
    expect(screen.getByTestId("ae-fix-conflicts-chat").parentElement).toHaveClass(
      "min-w-0",
      "text-ellipsis",
      "shrink-[9999999]",
    );
  });

  it("is only read out in the dock's row on a phone, which has room for the time at most", () => {
    render(withClient(<AeFixConflicts {...props} small />));
    expect(screen.getByRole("link").parentElement).toHaveClass("max-md:sr-only");
    const chip = screen.getByTestId("ae-fix-conflicts");
    expect(chip).toHaveClass("has-[a:focus-visible]:ring-2");
    // Never narrower than the word "Sent".
    expect(chip).toHaveClass("min-w-12", "md:max-w-56");
    expect(chip).not.toHaveClass("min-w-0");
  });

  it("keeps a button that is still to be pressed whole", () => {
    render(withClient(<AeFixConflicts {...props} fixing={false} sentAt={null} small />));
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveClass("shrink-0");
  });
});

describe("the click's own echo", () => {
  /** The fix route answers with a send at `sentAt` seconds. */
  function sends(sentAt: number) {
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/v1/ae/prs/fix-conflicts") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            message: "Fix conflicts: merge main in.",
            session_id: "conv_b",
            session_title: "Builder",
            sent_at: sentAt,
          }),
        };
      }
      if (init?.method === "POST") {
        return { ok: true, status: 200, json: async () => ({ queue_id: "qa_1" }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
  }
  const props = { sessionId: "s1", prUrl: URL, nowMs: NOW };

  async function press(view: ReturnType<typeof render>) {
    fireEvent.click(screen.getByTestId("ae-fix-conflicts"));
    await act(async () => {});
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent(/^Sent to Builder/);
    return view;
  }

  it("ends after the hold when the list never lists the fix as the chat's", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    sends(NOW / 1000);
    await press(render(withClient(<AeFixConflicts {...props} />)));
    act(() => {
      vi.advanceTimersByTime(AE_FIX_HOLD_MS);
    });
    expect(screen.getByTestId("ae-fix-conflicts")).toHaveTextContent("Fix conflicts");
    expect(screen.getByTestId("ae-fix-conflicts")).toBeEnabled();
  });

  it("ends at once when the list shows another send", async () => {
    sends(NOW / 1000);
    const view = await press(render(withClient(<AeFixConflicts {...props} />)));
    view.rerender(withClient(<AeFixConflicts {...props} sentAt={NOW / 1000 + 600} />));
    expect(screen.getByTestId("ae-fix-conflicts")).not.toHaveTextContent(/^Sent/);
  });
});

describe("Fix conflicts in the dock's row", () => {
  it("small keeps the button 24 px on a phone: no 44 px minimum, no auto height", () => {
    render(withClient(<AeFixConflicts sessionId="s1" prUrl={URL} nowMs={0} small />));
    const cls = screen.getByTestId("ae-fix-conflicts").className.split(/\s+/);
    expect(cls).toContain("max-md:min-h-0");
    expect(cls).not.toContain("max-md:min-h-11");
    expect(cls).not.toContain("max-md:h-auto");
  });
});

describe("the Timeline's line for a sent fix", () => {
  it("names the pull request, the chat it went to and whether that chat is on it", () => {
    const sent = {
      ...CONFLICT,
      url: "https://github.com/o/r/pull/954",
      fixing: true,
      fix_sent_at: NOW / 1000,
      fix_sent_to: "conv_b",
      fix_sent_to_title: "Builder",
      fix_chat_busy: true,
    };
    const view = render(<AeFixingRow item={sent} nowMs={NOW} />);
    const row = screen.getByTestId("ae-fixing-row");
    expect(row).toHaveTextContent(/^PR #954 conflict: fix sent .+ to Builder, working$/);
    expect(within(row).getByRole("link", { name: "Builder" })).toHaveAttribute("href", "/c/conv_b");
    view.rerender(<AeFixingRow item={{ ...sent, fix_chat_busy: false }} nowMs={NOW} />);
    expect(screen.getByTestId("ae-fixing-row")).toHaveTextContent(/idle, waiting for its push$/);
  });
});
