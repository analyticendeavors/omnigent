import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identity", () => ({ authenticatedFetch: fetchMock }));
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/routing", async (original) => ({
  ...(await original<object>()),
  useNavigate: () => navigateMock,
}));

import { aeHandedOffHoldKey, type AeHandedOff } from "@/lib/aeFamilyHandedOff";
import { aeResetActionsInFlight } from "@/lib/aeQueuedActions";
import { AE_WAITING_QUERY_KEY, aeCardHoldOf, type AeWaitingItem } from "@/lib/aeWaitingCards";
import { AeHandedOffBand } from "./AeHandedOffBand";

const item = (over: Partial<AeWaitingItem> = {}): AeWaitingItem => ({
  id: "card_lights",
  kind: "decide",
  text: "When should the fix go live?",
  choices: ["Go live tonight", "Wait for the weekend test"],
  pictures: [],
  session_id: "h1",
  session_title: "Bedroom ceiling lights",
  asked_at: 200,
  url: "/c/h1?message=resp_9",
  ...over,
});
const OLDER = item({
  id: "card_door",
  text: "Which door sensor?",
  choices: ["Front", "Back"],
  session_id: "h2",
  session_title: "Door sensors",
  asked_at: 100,
  url: "/c/h2?message=resp_2",
});
const POPUP = item({ id: "prompt:el_1", kind: "prompt", text: "wants to call Bash", choices: [] });
const handedOf = (cards: AeWaitingItem[], prompts: AeWaitingItem[] = []): AeHandedOff => ({
  cards,
  prompts,
  count: cards.length + prompts.length,
});

function show(handed: AeHandedOff) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (now: AeHandedOff) => (
    <QueryClientProvider client={client}>
      <AeHandedOffBand sessionId="me" handed={now} />
    </QueryClientProvider>
  );
  const view = render(tree(handed));
  return { ...view, client, poll: (now: AeHandedOff) => view.rerender(tree(now)) };
}
const cardOf = (id: string) =>
  within(screen.getAllByTestId("ae-q-card").find((one) => one.dataset.item === id)!);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ ok: true, queue_id: "q1" }));
  navigateMock.mockReset();
  aeResetActionsInFlight();
});
afterEach(cleanup);

describe("AeHandedOffBand", () => {
  it("heads with the count of cards and pop-ups, each named for its chat", () => {
    show(handedOf([item(), OLDER], [POPUP]));
    const band = screen.getByRole("region", { name: "Questions from chats this chat opened" });
    expect(within(band).getByRole("heading")).toHaveTextContent("Handed off · 3 questions");
    expect(screen.getAllByTestId("ae-q-from").map((one) => one.textContent)).toEqual([
      "Bedroom ceiling lights",
      "Door sensors",
    ]);
  });

  it("draws its cards and pop-up rows in grey, never amber", () => {
    show(handedOf([item()], [POPUP]));
    for (const box of [
      screen.getByTestId("ae-q-card"),
      screen.getByTestId("ae-handed-off-prompt"),
    ]) {
      expect(box.className).toContain("border-foreground/30");
      expect(box.className).not.toMatch(/amber|e8a23a/);
    }
    expect(screen.getByTestId("ae-q-answer-row").className).not.toMatch(/232_162_58/);
    expect(screen.getByRole("heading").className).toContain("text-muted-foreground");
  });

  it("keeps the asked status and the chat's extra words grey too; the kind tag stays amber", () => {
    show(
      handedOf([
        item({ explain_asked: true }),
        { ...OLDER, more: "Both fit.", explain_asked: true },
      ]),
    );
    for (const id of ["ae-q-explain-status", "ae-q-explain-status-q"]) {
      expect(cardOf("card_lights").getByTestId(id).className).not.toMatch(/amber|e8a23a/);
    }
    fireEvent.click(cardOf("card_door").getByTestId("ae-q-explain"));
    const more = cardOf("card_door").getByTestId("ae-q-more");
    expect(more.outerHTML).toContain("Asked the chat to explain");
    expect(more.outerHTML).not.toMatch(/amber|e8a23a/);
    expect(cardOf("card_door").getByTestId("ae-q-kind").className).toMatch(/amber|e8a23a/);
  });

  it("answers a card in place by its own id", async () => {
    show(handedOf([item(), OLDER]));
    fireEvent.click(cardOf("card_door").getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([path]) => String(path))).toContain(
        "/v1/ae/cards/card_door/answer",
      ),
    );
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("gives a pop-up only a way to its chat", () => {
    show(handedOf([], [POPUP]));
    const row = within(screen.getByTestId("ae-handed-off-prompt"));
    expect(row.getByText("Bedroom ceiling lights")).toBeInTheDocument();
    expect(row.getByText("wants to call Bash")).toBeInTheDocument();
    expect(row.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(row.getByRole("button", { name: /Open chat/ }));
    expect(navigateMock).toHaveBeenCalledWith("/c/h1");
  });

  it("keeps a look card a push made unready answerable while its reply is typed", () => {
    const look = item({ id: "card_look", kind: "look", choices: [] });
    const { client, poll } = show(handedOf([look]));
    fireEvent.change(cardOf("card_look").getByRole("textbox"), { target: { value: "Bigger" } });
    const unready = { ...look, getting_ready: true };
    act(() => client.setQueryData(AE_WAITING_QUERY_KEY, { items: [unready] }));
    poll(handedOf([]));
    expect(cardOf("card_look").getByRole("textbox")).toHaveValue("Bigger");
    expect(cardOf("card_look").queryByTestId("ae-q-dismiss")).toBeNull();
    fireEvent.change(cardOf("card_look").getByRole("textbox"), { target: { value: "" } });
    expect(cardOf("card_look").getByRole("textbox")).toHaveValue("");
  });

  it("holds no unready card whose reply was emptied while it was ready", () => {
    const look = item({ id: "card_look", kind: "look", choices: [] });
    const { client, poll } = show(handedOf([look, OLDER]));
    const field = () => cardOf("card_look").getByRole("textbox");
    fireEvent.change(field(), { target: { value: "Bigger" } });
    fireEvent.change(field(), { target: { value: "" } });
    act(() =>
      client.setQueryData(AE_WAITING_QUERY_KEY, { items: [{ ...look, getting_ready: true }] }),
    );
    poll(handedOf([OLDER]));
    expect(screen.getAllByTestId("ae-q-card").map((one) => one.dataset.item)).toEqual([
      "card_door",
    ]);
  });

  it("keeps each card's typed reply across polls, and holds it for the dock", () => {
    const { client, poll } = show(handedOf([item(), OLDER]));
    const hold = () => aeCardHoldOf(client, aeHandedOffHoldKey("me"))?.item.id ?? null;
    expect(hold()).toBeNull();
    fireEvent.change(cardOf("card_door").getByTestId("ae-q-reply"), { target: { value: "side" } });
    expect(hold()).toBe("card_door");
    // The chat's own hold is another one.
    expect(aeCardHoldOf(client, "me")).toBeNull();
    // Answered elsewhere under the reply: it stays, read only, until Dismiss.
    poll(handedOf([item()]));
    expect(cardOf("card_door").getByTestId("ae-q-reply")).toHaveValue("side");
    expect(cardOf("card_door").getByTestId("ae-q-note")).toHaveTextContent("Answered elsewhere");
    expect(cardOf("card_lights").getByTestId("ae-q-reply")).toHaveValue("");
    fireEvent.click(cardOf("card_door").getByTestId("ae-q-dismiss"));
    expect(screen.getAllByTestId("ae-q-card")).toHaveLength(1);
    expect(hold()).toBeNull();
  });
});
