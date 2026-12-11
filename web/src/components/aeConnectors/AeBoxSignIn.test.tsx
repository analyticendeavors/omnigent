import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aeSignInLinkHost } from "@/lib/aeBoxSignIn";
import { authenticatedFetch } from "@/lib/identity";
import {
  AeBoxSignInButton,
  AeBoxSignInPanel,
  aeBoxSignInWord,
  useAeBoxSignIn,
} from "./AeBoxSignIn";

vi.mock("@/lib/identity", () => ({ authenticatedFetch: vi.fn() }));

const LINK = "https://auth.example.com/authorize?state=s&redirect_uri=x";
const RUN_ID = "r".repeat(24);
const STARTED = { status: "started", run_id: RUN_ID, link: LINK, expires_in: 600 };

type Reply = Record<string, unknown> | number;
/** Answers each POST in turn: an object as JSON, a number as that HTTP status. */
function replies(...answers: Reply[]) {
  const queue = [...answers];
  vi.mocked(authenticatedFetch).mockImplementation(async () => {
    const next = queue.shift() ?? { status: "cancelled" };
    return typeof next === "number" ? new Response(null, { status: next }) : Response.json(next);
  });
}

const calls = () =>
  vi.mocked(authenticatedFetch).mock.calls.map(([url, init]) => ({
    url,
    body: JSON.parse(String(init?.body)),
    type: new Headers(init?.headers).get("Content-Type"),
  }));

const noop = () => {};

function Harness({
  onConnected = noop,
  hostId = "h1",
  stale = false,
}: {
  onConnected?: () => void;
  hostId?: string;
  stale?: boolean;
}) {
  const state = useAeBoxSignIn(hostId, "example-docs", onConnected, stale);
  return (
    <div>
      <span data-testid="word">{aeBoxSignInWord(state) ?? state.phase.kind}</span>
      {state.phase.kind === "idle" && (
        <AeBoxSignInButton name="example-docs" onClick={() => void state.start()} />
      )}
      <AeBoxSignInPanel name="example-docs" state={state} />
    </div>
  );
}

/** The next POST waits until the returned function is called with its answer. */
function heldReply() {
  let answer: (reply: Record<string, unknown>) => void = noop;
  vi.mocked(authenticatedFetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = (reply) => resolve(Response.json(reply));
      }),
  );
  return (reply: Record<string, unknown>) => act(async () => answer(reply));
}

const ADDRESS = "http://localhost:5/callback?code=c&state=s";

const signIn = () =>
  fireEvent.click(screen.getByRole("button", { name: "Sign in to example-docs on this machine" }));
const input = () => screen.getByRole("textbox", { name: "Address the sign-in tab ends on" });
const finish = () => screen.getByRole("button", { name: "Finish" });

describe("box connector sign-in", () => {
  beforeEach(() => {
    vi.mocked(authenticatedFetch).mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens steps with the link's host, and finishes with the address in the body", async () => {
    const onConnected = vi.fn();
    replies(STARTED, { status: "connected" });
    render(<Harness onConnected={onConnected} />);
    expect(screen.getByRole("button", { name: /Sign in to/ }).title).toBe(
      "Signs in on this machine",
    );
    signIn();
    expect(screen.getByTestId("word").textContent).toBe("signing in");
    const link = await screen.findByRole("link", { name: /Open the sign-in page/ });
    expect(link.getAttribute("href")).toBe(LINK);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(document.activeElement).toBe(link);
    expect(screen.getByText("auth.example.com").tagName).toBe("B");
    expect(screen.getByText("Works for 10 min")).toBeTruthy();
    expect((finish() as HTMLButtonElement).disabled).toBe(true);
    const address = "http://localhost:5/callback?code=c&state=s";
    fireEvent.change(input(), { target: { value: ` ${address} ` } });
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("group")).toBeNull();
    expect(calls()).toEqual([
      {
        url: "/v1/hosts/h1/claude-connectors/sign-in",
        body: { name: "example-docs" },
        type: "application/json",
      },
      {
        url: "/v1/hosts/h1/claude-connectors/sign-in/finish",
        body: { run_id: RUN_ID, address },
        type: "application/json",
      },
    ]);
  });

  it("marks a mismatched paste and waits for new text before Finish works again", async () => {
    replies(STARTED, { status: "mismatch" }, { status: "connected" });
    render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    fireEvent.change(input(), { target: { value: "http://localhost:5/callback?code=old" } });
    fireEvent.click(finish());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "That address is from a different sign-in. Copy it again from the tab you just approved.",
    );
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(input().getAttribute("aria-describedby")).toBe(alert.id);
    expect(input().className).toContain("border-destructive");
    expect((finish() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input(), { target: { value: "http://localhost:5/callback?code=new" } });
    expect((finish() as HTMLButtonElement).disabled).toBe(false);
    expect(input().getAttribute("aria-invalid")).toBeNull();
  });

  it.each([
    ["javascript:alert(1)"],
    ["http://auth.example.com/authorize"],
    ["https://user:pw@auth.example.com/"],
  ])("never renders an unsafe link: %s", async (link) => {
    replies({ ...STARTED, link });
    render(<Harness />);
    signIn();
    await screen.findByText("The sign-in could not start.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    [501, "Update OmniGent on this machine to sign in from here."],
    [409, "Could not reach this machine."],
    [{ status: "failed" }, "The sign-in could not start."],
    [504, "This machine did not answer in time."],
    [{ status: "not_eligible" }, "This server cannot be signed in from here."],
    [{ status: "unavailable" }, "Claude Code is not ready on this machine."],
  ] as [Reply, string][])(
    "says why a start failed (%o) and offers Try again",
    async (answer, text) => {
      replies(answer, STARTED);
      render(<Harness />);
      signIn();
      expect((await screen.findByRole("status")).textContent).toBe(text);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByRole("link", { name: /Open the sign-in page/ });
    },
  );

  it("Cancel closes the steps and ends the run on the host", async () => {
    replies(STARTED, { status: "cancelled" });
    render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    fireEvent.click(screen.getByRole("button", { name: "Cancel signing in to example-docs" }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: /Sign in to/ })).toBeTruthy();
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1]).toMatchObject({
      url: "/v1/hosts/h1/claude-connectors/sign-in/cancel",
      body: { run_id: RUN_ID },
    });
  });

  it("says the link expired after 10 minutes and offers Start again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    replies(STARTED);
    render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    await act(async () => {
      vi.advanceTimersByTime(600_000);
    });
    expect(screen.getByRole("status").textContent).toBe("The sign-in link expired.");
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("a failed finish ends this sign-in and offers Start again", async () => {
    replies(STARTED, { status: "failed" });
    render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    fireEvent.change(input(), { target: { value: "http://localhost:5/callback?code=c" } });
    fireEvent.click(finish());
    expect((await screen.findByRole("status")).textContent).toBe("The sign-in did not finish.");
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("a host switch during start drops the reply and cancels the run it began", async () => {
    replies();
    const answer = heldReply();
    const view = render(<Harness />);
    signIn();
    view.rerender(<Harness hostId="h2" />);
    expect(screen.getByRole("button", { name: /Sign in to/ })).toBeTruthy();
    await answer(STARTED);
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1]).toMatchObject({
      url: "/v1/hosts/h1/claude-connectors/sign-in/cancel",
      body: { run_id: RUN_ID },
    });
  });

  it("a host switch with the steps open cancels the run on the old host", async () => {
    replies(STARTED);
    const view = render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    view.rerender(<Harness hostId="h2" />);
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1].url).toBe("/v1/hosts/h1/claude-connectors/sign-in/cancel");
  });

  it("closing the row with the steps open cancels the run", async () => {
    replies(STARTED);
    const view = render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    view.unmount();
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1]).toMatchObject({
      url: "/v1/hosts/h1/claude-connectors/sign-in/cancel",
      body: { run_id: RUN_ID },
    });
  });

  it("Cancel waits while Finish runs, and a late connected still counts", async () => {
    const onConnected = vi.fn();
    replies(STARTED);
    const view = render(<Harness onConnected={onConnected} />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    const answer = heldReply();
    fireEvent.change(input(), { target: { value: ADDRESS } });
    fireEvent.click(finish());
    const cancel = screen.getByRole("button", { name: "Cancel signing in to example-docs" });
    expect((cancel as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(cancel);
    expect(screen.getByRole("group")).toBeTruthy();
    view.rerender(<Harness onConnected={onConnected} hostId="h2" />);
    await answer({ status: "connected" });
    expect(onConnected).toHaveBeenCalledOnce();
    // Mid-Finish the host ends the run itself: no cancel was sent.
    expect(calls().map((call) => call.url)).not.toContain(
      "/v1/hosts/h1/claude-connectors/sign-in/cancel",
    );
  });

  it("a refused address (4xx) reads as a paste error, and busy says to wait", async () => {
    replies(STARTED, 422, { status: "busy" });
    render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    fireEvent.change(input(), { target: { value: ADDRESS } });
    fireEvent.click(finish());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That is not the address the tab ends on. It starts with http://localhost.",
    );
    expect(input().getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input(), { target: { value: ADDRESS + "x" } });
    fireEvent.click(finish());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Still finishing the last step. Try again in a moment.",
      ),
    );
    expect(input().getAttribute("aria-invalid")).toBeNull();
  });

  it("a row that needs sign-in again after success gets its button back", async () => {
    replies(STARTED, { status: "connected" });
    const view = render(<Harness />);
    signIn();
    await screen.findByRole("link", { name: /Open the sign-in page/ });
    fireEvent.change(input(), { target: { value: ADDRESS } });
    fireEvent.click(finish());
    await waitFor(() => expect(screen.getByTestId("word").textContent).toBe("connected"));
    view.rerender(<Harness stale />);
    expect(screen.getByTestId("word").textContent).toBe("idle");
    expect(screen.getByRole("button", { name: /Sign in to/ })).toBeTruthy();
  });

  it("checks a link before naming its host", () => {
    expect(aeSignInLinkHost(LINK)).toBe("auth.example.com");
    for (const bad of [
      null,
      "",
      "javascript:alert(1)",
      "http://auth.example.com/",
      "https://u@auth.example.com/",
      "https://auth.example.com/a b",
      "https://auth.example.com/\u0007",
      "https://auth.exаmple.com/",
    ])
      expect(aeSignInLinkHost(bad)).toBeNull();
  });
});
