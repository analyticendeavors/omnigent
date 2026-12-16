// W4: the owner's answers wait on the server, shown as one dock line with Show and Undo (2B, 1A).
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));

import { AeQueuedAnswers, aeQueuedLine } from "@/components/aeProgress/AeQueuedAnswers";
import type { AeWaitingItem, AeWaitingList } from "@/lib/aeWaitingCards";
import { AE_WAITING_QUERY_KEY } from "@/lib/aeWaitingKey";
import { aeActRoute, aeBindWaitingClient, aeMoveToQueued } from "@/lib/aeServerQueue";

const card = (id: string, over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
  id,
  kind: "vote",
  text: `Pick ${id}`,
  choices: ["A", "B"],
  pictures: [],
  session_id: "s1",
  session_title: "Shorts tracker",
  asked_at: 0,
  url: "/c/s1",
  ...over,
});

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
});

describe("W4: acts go to the server's queue", () => {
  it("posts answer, dismiss, done and dropped with deliver queue", () => {
    const c = card("card_1");
    expect(aeActRoute(c, { kind: "answer", answer: "B" })).toEqual({
      path: "/v1/ae/cards/card_1/answer",
      body: { answer: "B", deliver: "queue" },
    });
    expect(aeActRoute(c, { kind: "dismiss", reason: "not_needed" }).body).toEqual({
      reason: "not_needed",
      deliver: "queue",
    });
    const step = card("step:s1:s4", { kind: "task" });
    expect(
      aeActRoute(step, { kind: "step", stepId: "s4", reason: "already_done", as: "done" }),
    ).toEqual({
      path: "/v1/ae/steps/dismiss",
      body: {
        session_id: "s1",
        step_id: "s4",
        reason: "already_done",
        as: "done",
        deliver: "queue",
      },
    });
  });

  it("moves the item to queued and takes it off the chat's count", () => {
    const list = {
      items: [card("card_1"), card("card_2")],
      queued: [],
      counts: { vote: 2 },
      counts_by_session: { s1: 2 },
      total: 2,
      degraded: [],
    } as unknown as AeWaitingList;
    const next = aeMoveToQueued(list, "card_1", "Shorts tracker: B", "answer");
    expect(next.items.map((i) => i.id)).toEqual(["card_2"]);
    expect(next.counts_by_session.s1).toBe(1);
    expect(next.total).toBe(1);
    expect(next.queued[0]).toMatchObject({ id: "card_1", state: "queued", queued_act: "answer" });
    // The server's queue id lands on the queued entry once the post answers.
    expect(aeMoveToQueued(next, "card_1", "x", "answer", "q9").queued[0].queue_id).toBe("q9");
  });
});

describe("W4: the dock's queued line (2B) and its Show list (1A)", () => {
  const queued = [
    card("card_1", { state: "queued", queue_id: "q1", queued_line: "B: grouped by episode" }),
    card("card_2", { state: "queued", queue_id: "q2", queued_line: "A: weekly" }),
    card("card_3", { state: "queued", queue_id: "q3", queued_line: "Done" }),
  ];

  it("says how many are answered and that they send when the chat is free", () => {
    render(<AeQueuedAnswers queued={queued} />);
    expect(screen.getByTestId("ae-queued-line")).toHaveTextContent(
      "3 answered · sends when the chat is free",
    );
    expect(aeQueuedLine(1)).toBe("1 answered · sends when the chat is free");
  });

  it("Show lists each answer with its own Undo, which calls the undo route", async () => {
    const qc = new QueryClient();
    qc.setQueryData(AE_WAITING_QUERY_KEY, { items: [], queued });
    aeBindWaitingClient(qc);
    render(<AeQueuedAnswers queued={queued} />);
    fireEvent.click(screen.getByTestId("ae-queued-show"));
    const rows = screen.getAllByTestId("ae-queued-item");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Shorts tracker: B: grouped by episode");
    fireEvent.click(within(rows[1]).getByTestId("ae-queued-undo"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/v1/ae/queue/q2/undo");
  });

  it("Undo on the line takes every queued answer back", async () => {
    render(<AeQueuedAnswers queued={queued} />);
    fireEvent.click(screen.getByTestId("ae-queued-undo-all"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/v1/ae/queue/q1/undo",
      "/v1/ae/queue/q2/undo",
      "/v1/ae/queue/q3/undo",
    ]);
  });

  it.each([
    [404, "Nothing left to undo: it was already sent or taken back."],
    [409, "Too late to undo: it is being sent now."],
    [500, "Could not undo it: boom. Try again."],
  ])("a refused Undo (%s) says why in plain words", async (status, words) => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: "boom" } }, { status }),
    );
    const said: unknown[] = [];
    const hear = (event: Event) => said.push((event as CustomEvent).detail.content);
    window.addEventListener("omnigent:toast", hear);
    render(<AeQueuedAnswers queued={queued.slice(0, 1)} />);
    fireEvent.click(screen.getByTestId("ae-queued-undo-all"));
    await vi.waitFor(() => expect(said).toEqual([words]));
    window.removeEventListener("omnigent:toast", hear);
  });

  it("draws nothing when nothing is queued", () => {
    const { container } = render(<AeQueuedAnswers queued={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
