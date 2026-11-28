import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), toastError: vi.fn() }));
vi.mock("@/lib/identity", () => ({ authenticatedFetch: mocks.fetch }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));

import { AeMasterChatRow } from "./AeMasterChatRow";

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderRow(path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <AeMasterChatRow />
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

const gets = () =>
  mocks.fetch.mock.calls.filter(([, init]) => (init as RequestInit)?.method === "GET");

function answerGet(body: unknown, status = 200) {
  mocks.fetch.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === "POST" ? json(500, {}) : json(status, body),
  );
}

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.toastError.mockReset();
});
afterEach(cleanup);

describe("AeMasterChatRow", () => {
  it("shows the waiting count with a plural label", async () => {
    answerGet({ session_id: null, waiting: 9 });
    renderRow();
    const pill = await screen.findByTestId("ae-master-chat-count");
    expect(pill.textContent).toBe("9");
    expect(pill.getAttribute("aria-label")).toBe("9 sessions waiting on you");
  });

  it("says 1 session in the singular", async () => {
    answerGet({ session_id: null, waiting: 1 });
    renderRow();
    expect((await screen.findByLabelText("1 session waiting on you")).textContent).toBe("1");
  });

  it.each([0, null])("shows no pill at %s", async (waiting) => {
    answerGet({ session_id: null, waiting });
    renderRow();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    await screen.findByTestId("ae-master-chat-row");
    expect(screen.queryByTestId("ae-master-chat-count")).toBeNull();
  });

  it("renders without a pill when an older server answers 404", async () => {
    answerGet({ detail: "Not Found" }, 404);
    renderRow();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    expect(screen.getByTestId("ae-master-chat-row")).toBeTruthy();
    expect(screen.queryByTestId("ae-master-chat-count")).toBeNull();
  });

  it("is a real link to the session when the id is known, active on that page", async () => {
    answerGet({ session_id: "conv_m", waiting: 2 });
    renderRow("/c/conv_m");
    await waitFor(() =>
      expect(screen.getByTestId("ae-master-chat-row").getAttribute("href")).toBe("/c/conv_m"),
    );
    expect(screen.getByRole("link", { name: /Master chat/ }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("posts, then opens the new session, ignoring a second click meanwhile", async () => {
    let finish: (r: Response) => void = () => {};
    mocks.fetch.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Promise<Response>((resolve) => {
            finish = resolve;
          })
        : json(200, { session_id: null, waiting: 0 }),
    );
    renderRow();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    const link = screen.getByRole("link", { name: /Master chat/ });
    fireEvent.click(link);
    fireEvent.click(link);
    const posts = () =>
      mocks.fetch.mock.calls.filter(([, init]) => (init as RequestInit)?.method === "POST");
    expect(posts()).toHaveLength(1);
    finish(
      new Response(JSON.stringify({ session_id: "conv_new", created: true }), { status: 200 }),
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/c/conv_new"));
  });

  it("shows the server's sentence when the create fails, and stays usable", async () => {
    mocks.fetch.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json(503, { error: { message: "no master chat was started: no host" } })
        : json(200, { session_id: null, waiting: 0 }),
    );
    renderRow();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    const link = screen.getByRole("link", { name: /Master chat/ });
    fireEvent.click(link);
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith("no master chat was started: no host"),
    );
    expect(screen.getByTestId("where").textContent).toBe("/");
    fireEvent.click(link);
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2));
  });

  it("does not read again when the cached conversation rows change", async () => {
    answerGet({ session_id: "conv_m", waiting: 2 });
    const { qc } = renderRow();
    await waitFor(() => expect(gets()).toHaveLength(1));
    qc.setQueryData(["conversations", "list"], { pages: [{ data: [] }], pageParams: [] });
    await new Promise((resolve) => {
      setTimeout(resolve, 60);
    });
    expect(gets()).toHaveLength(1);
  });

  it("reads again after a successful POST", async () => {
    mocks.fetch.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json(200, { session_id: "conv_new", created: true })
        : json(200, { session_id: null, waiting: 0 }),
    );
    renderRow();
    await waitFor(() => expect(gets()).toHaveLength(1));
    fireEvent.click(screen.getByRole("link", { name: /Master chat/ }));
    await waitFor(() => expect(gets()).toHaveLength(2));
  });

  it("keeps the earlier id when a later read fails with a 502", async () => {
    answerGet({ session_id: "conv_m", waiting: 1 });
    const { qc } = renderRow();
    await waitFor(() =>
      expect(screen.getByTestId("ae-master-chat-row").getAttribute("href")).toBe("/c/conv_m"),
    );
    answerGet({ error: { message: "bad gateway" } }, 502);
    await qc.invalidateQueries({ queryKey: ["ae", "master-chat"] });
    await waitFor(() => expect(gets()).toHaveLength(2));
    expect(screen.getByTestId("ae-master-chat-row").getAttribute("href")).toBe("/c/conv_m");
  });

  it("reads a 404 as no master chat", async () => {
    answerGet({ detail: "Not Found" }, 404);
    renderRow();
    await waitFor(() => expect(gets()).toHaveLength(1));
    expect(screen.getByTestId("ae-master-chat-row").getAttribute("href")).not.toMatch(/^\/c\//);
  });
});

describe("AeMasterChatRow server note dot", () => {
  const seenPosts = () =>
    mocks.fetch.mock.calls.filter(([url]) => url === "/v1/ae/master-chat/seen");

  /** GET answers `unseen` until a `seen` POST succeeds (then false), like the server. */
  function serverWithNote(options: { seenStatus?: number; unseen?: unknown } = {}) {
    let unseen: unknown = "unseen" in options ? options.unseen : true;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/v1/ae/master-chat/seen") {
        if ((options.seenStatus ?? 200) < 300) unseen = false;
        return json(options.seenStatus ?? 200, { unseen: false });
      }
      if (init?.method === "POST") return json(500, {});
      const body: Record<string, unknown> = { session_id: "conv_m", waiting: 8 };
      if (unseen !== undefined) body.unseen = unseen;
      return json(200, body);
    });
  }

  function setVisibility(state: "visible" | "hidden") {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  }

  afterEach(() => setVisibility("visible"));

  it("shows the dot, named for a screen reader, left of the count pill", async () => {
    serverWithNote();
    renderRow();
    const dot = await screen.findByRole("img", { name: "New server note" });
    const pill = screen.getByTestId("ae-master-chat-count");
    expect(dot.parentElement).toBe(pill.parentElement);
    expect(dot.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sits where the pill would be when there is no pill", async () => {
    mocks.fetch.mockImplementation(() =>
      json(200, { session_id: "conv_m", waiting: 0, unseen: true }),
    );
    renderRow();
    await screen.findByRole("img", { name: "New server note" });
    expect(screen.queryByTestId("ae-master-chat-count")).toBeNull();
  });

  it.each([false, undefined])("shows no dot when unseen is %s", async (unseen) => {
    serverWithNote({ unseen });
    renderRow();
    await screen.findByTestId("ae-master-chat-count");
    expect(screen.queryByRole("img", { name: "New server note" })).toBeNull();
  });

  it("posts seen once when the chat is open and visible, then the dot goes", async () => {
    serverWithNote();
    renderRow("/c/conv_m");
    await waitFor(() => expect(seenPosts()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("img", { name: "New server note" })).toBeNull());
    expect(seenPosts()).toHaveLength(1);
  });

  it("does not post seen when the chat is not the open one", async () => {
    serverWithNote();
    renderRow("/c/other");
    await screen.findByRole("img", { name: "New server note" });
    expect(seenPosts()).toHaveLength(0);
  });

  it("does not post seen while the page is hidden, and does once it is shown", async () => {
    setVisibility("hidden");
    serverWithNote();
    renderRow("/c/conv_m");
    await screen.findByRole("img", { name: "New server note" });
    expect(seenPosts()).toHaveLength(0);
    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(seenPosts()).toHaveLength(1));
  });

  it("leaves the dot when seen fails", async () => {
    serverWithNote({ seenStatus: 500 });
    renderRow("/c/conv_m");
    await waitFor(() => expect(seenPosts()).toHaveLength(1));
    await waitFor(() => expect(gets()).toHaveLength(1));
    expect(screen.getByRole("img", { name: "New server note" })).toBeTruthy();
  });
});
