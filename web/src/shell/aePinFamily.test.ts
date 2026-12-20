// Pin a lead's family (omnigent-ae, 2026-10-26; the question 2026-10-31):
//   1. Setting "parent": the single toggle runs, with no read and no question.
//   2. On: pinning a lead pins it and its open sessions, lead first; reference,
//      archived and already pinned sessions are left alone.
//   3. On: a family that needs more pin spots than are free pins nothing and says so.
//   4. On: unpinning the lead unpins every pinned session of the family, with one Undo
//      that re-pins them at their old values.
//   5. On: a session started by another, or one that leads nothing, toggles alone.
//   6. A failed read changes nothing and says so (when asking, it toggles alone); a double click reads once.
//   7. Without shared pins, only the viewer's sessions count and get pinned.
//   8. A member the sidebar has not loaded is seeded into the cache before its pin.
//   9. Setting "ask" (the default, and the old "off"): a dialog first; each button, Cancel,
//      and no question for a lead with nothing to bring along. The old "on" is "family".

import { QueryClient } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ConversationsModule from "@/hooks/useConversations";
import { PINNED_CONVERSATIONS_KEY, type Conversation } from "@/hooks/useConversations";
import { readAePinFamily, writeAePinFamily } from "@/lib/aePinFamily";
import { answerPinFamily, usePinFamilyQuestion } from "@/lib/aePinFamilyChoice";
import { PINNED_LABEL_KEY } from "@/lib/sessionListCache";

const mocks = vi.hoisted(() => ({ read: vi.fn(), toast: vi.fn(), showToast: vi.fn() }));

vi.mock("@/hooks/useConversations", async (importOriginal) => ({
  ...(await importOriginal<typeof ConversationsModule>()),
  fetchConversationsPage: mocks.read,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/ui/toast", () => ({ showToast: mocks.showToast }));
vi.mock("@/lib/identity", () => ({ getCurrentUserId: () => "me@example.com" }));

import { aeTogglePinFamily, resetAePinFamilyForTests } from "./aePinFamily";

function session(
  id: string,
  labels: Record<string, string> = {},
  extra: Partial<Conversation> = {},
) {
  return {
    id,
    object: "conversation",
    title: id,
    created_at: 0,
    updated_at: 0,
    labels,
    permission_level: null,
    status: "idle",
    ...extra,
  } as Conversation;
}

const LEAD = session("lead");
const child = (id: string, status = "working", parent = "lead") =>
  session(id, { "ae.orch": parent, "ae.status": status });

let queryClient: QueryClient;
type WritePin = (vars: { id: string; pinned: boolean; pinnedAt?: number }) => Promise<unknown>;
let writePin: Mock<WritePin>;
let alone: Mock<() => void>;

/** The session list the read returns: *open* rows, and *archived* ones. */
function sessionList(open: Conversation[], archived: Conversation[] = []) {
  mocks.read.mockImplementation(async ({ visibility }: { visibility?: string }) => ({
    data: visibility === "archived" ? archived : open,
    has_more: false,
    last_id: null,
  }));
}

/** Sessions pinned now, with their pin values. */
function pinned(pins: Record<string, number>) {
  queryClient.setQueryData(PINNED_CONVERSATIONS_KEY, {
    conversations: Object.entries(pins).map(([id, at]) =>
      session(id, { [PINNED_LABEL_KEY]: String(at) }),
    ),
    filterHonored: true,
  });
}

function toggle(target: Conversation, isPinned: boolean, pinCap = 30, includeShared = true) {
  aeTogglePinFamily({
    queryClient,
    writePin,
    session: target,
    pinned: isPinned,
    pinCap,
    includeShared,
    alone,
  });
}

const settle = () =>
  vi
    .waitFor(() => expect(mocks.read).toHaveBeenCalled())
    .then(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 10);
        }),
    );

beforeEach(() => {
  window.localStorage.clear();
  writeAePinFamily("family");
  answerPinFamily("cancel");
  resetAePinFamilyForTests();
  queryClient = new QueryClient();
  pinned({});
  writePin = vi.fn<WritePin>(() => Promise.resolve({}));
  alone = vi.fn<() => void>();
  mocks.read.mockReset();
  mocks.toast.mockReset();
  mocks.showToast.mockReset();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("aeTogglePinFamily", () => {
  it("toggles alone, with no read, while the setting is parent", () => {
    writeAePinFamily("parent");
    sessionList([LEAD, child("a")]);
    toggle(LEAD, false);
    expect(alone).toHaveBeenCalledTimes(1);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(writePin).not.toHaveBeenCalled();
  });

  it("pins the lead, then its open sessions, and nothing closed or pinned already", async () => {
    sessionList(
      [LEAD, child("a"), child("b", "review"), child("ref", "reference"), child("c")],
      [session("old", { "ae.orch": "lead" }, { archived: true })],
    );
    pinned({ c: 5 });
    toggle(LEAD, false);
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(3));
    expect(writePin.mock.calls.map(([w]) => w)).toEqual([
      { id: "lead", pinned: true },
      { id: "a", pinned: true },
      { id: "b", pinned: true },
    ]);
    expect(alone).not.toHaveBeenCalled();
  });

  it("pins a grandchild started by an open session", async () => {
    sessionList([LEAD, child("a"), child("g", "working", "a")]);
    toggle(LEAD, false);
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(3));
    expect(writePin.mock.calls.map(([w]) => w.id)).toEqual(["lead", "a", "g"]);
  });

  describe("a handoff chat opened by the lead", () => {
    const handoff = session("handoff", { "ae.orch": "1", "ae.opened_by": "lead" });
    const helper = child("c", "working", "handoff");

    it("is left out of its opener's pin cascade, with its helper", async () => {
      sessionList([LEAD, child("a"), handoff, helper]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(writePin.mock.calls.map(([w]) => w.id)).toEqual(["lead", "a"]);
    });

    it.each(["lead", "no-such-chat"])(
      "keeps its own helpers when it is the one pinned (opener label %s)",
      async (opener) => {
        sessionList([
          LEAD,
          child("a"),
          session("handoff", { "ae.orch": "1", "ae.opened_by": opener }),
          helper,
        ]);
        toggle(handoff, false);
        await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
        expect(writePin.mock.calls.map(([w]) => w.id)).toEqual(["handoff", "c"]);
      },
    );
  });

  it("pins nothing and says so when the family needs more spots than are free", async () => {
    sessionList([LEAD, child("a"), child("b")]);
    pinned({ x: 1, y: 2 });
    toggle(LEAD, false, 4);
    await settle();
    expect(writePin).not.toHaveBeenCalled();
    expect(alone).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith(
      "Not enough pin spots for this family (3 needed, 2 free). Nothing was pinned.",
    );
  });

  it("stops at the first pin that fails and says how many saved", async () => {
    sessionList([LEAD, child("a"), child("b")]);
    writePin.mockImplementation(({ id }: { id: string }) =>
      id === "a" ? Promise.reject(new Error("refused")) : Promise.resolve({}),
    );
    toggle(LEAD, false);
    await settle();
    expect(writePin.mock.calls.map(([w]) => w.id)).toEqual(["lead", "a"]);
    expect(mocks.showToast).toHaveBeenCalledWith(
      "Pinned 1 of 3 family sessions; the rest did not save. Pin them again to retry.",
    );
  });

  it("does not pin the lead again when it was pinned while the family was read", async () => {
    sessionList([LEAD, child("a")]);
    mocks.read.mockImplementationOnce(async () => {
      pinned({ lead: 7 });
      return { data: [LEAD, child("a")], has_more: false, last_id: null };
    });
    toggle(LEAD, false);
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(1));
    expect(writePin.mock.calls[0][0]).toEqual({ id: "a", pinned: true });
  });

  describe("without shared pins", () => {
    const theirs = (id: string, extra: Record<string, string> = {}) =>
      session(id, { [PINNED_LABEL_KEY]: "1", ...extra }, { owner: "other@example.com" });

    it("counts only the viewer's pins against the cap", async () => {
      sessionList([LEAD, child("a")]);
      queryClient.setQueryData(PINNED_CONVERSATIONS_KEY, {
        conversations: [session("x", { [PINNED_LABEL_KEY]: "1" }), theirs("s1"), theirs("s2")],
        filterHonored: true,
      });
      toggle(LEAD, false, 3, false);
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(mocks.showToast).not.toHaveBeenCalled();
    });

    it("leaves another person's session in the family unpinned", async () => {
      sessionList([
        LEAD,
        child("a"),
        session("s", { "ae.orch": "lead", "ae.status": "working" }, { owner: "other@example.com" }),
      ]);
      toggle(LEAD, false, 30, false);
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(writePin.mock.calls.map(([w]) => w.id)).toEqual(["lead", "a"]);
    });
  });

  it("seeds a member the sidebar has not loaded before pinning it", async () => {
    const far = child("far");
    sessionList([LEAD, far]);
    let seen: unknown;
    writePin.mockImplementation(({ id }: { id: string }) => {
      if (id === "far") seen = queryClient.getQueryData(["conversation-backfill", "far"]);
      return Promise.resolve({});
    });
    toggle(LEAD, false);
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
    expect(seen).toEqual(far);
  });

  it("toggles a loaded child alone, with no read, from its cached labels", () => {
    queryClient.setQueryData(["conversations", "x"], {
      pages: [{ data: [child("a")] }],
      pageParams: [undefined],
    });
    // The sidebar knows only the id of a row it has not pinned.
    toggle({ id: "a" } as Conversation, false);
    expect(alone).toHaveBeenCalledTimes(1);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("unpins the lead and every pinned family session, and Undo re-pins them where they were", async () => {
    sessionList([LEAD, child("a"), child("b"), child("ref", "reference")]);
    pinned({ lead: 10, a: 11, ref: 12 });
    toggle(LEAD, true);
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect(writePin.mock.calls.map(([w]) => w)).toEqual([
      { id: "lead", pinned: false },
      { id: "a", pinned: false },
      { id: "ref", pinned: false },
    ]);
    const [title, opts] = mocks.toast.mock.calls[0];
    expect(title).toBe("Unpinned 3 sessions");
    writePin.mockClear();
    pinned({});
    opts.action.onClick();
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(3));
    expect(writePin.mock.calls.map(([w]) => w)).toEqual([
      { id: "lead", pinned: true, pinnedAt: 10 },
      { id: "a", pinned: true, pinnedAt: 11 },
      { id: "ref", pinned: true, pinnedAt: 12 },
    ]);
  });

  it("unpins alone when no other family session is pinned", async () => {
    sessionList([LEAD, child("a")]);
    pinned({ lead: 10 });
    toggle(LEAD, true);
    await settle();
    expect(alone).toHaveBeenCalledTimes(1);
    expect(writePin).not.toHaveBeenCalled();
  });

  it("toggles a session started by another alone, with no read", () => {
    toggle(child("a"), false);
    expect(alone).toHaveBeenCalledTimes(1);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("toggles a session that leads nothing alone", async () => {
    sessionList([LEAD, session("other")]);
    toggle(LEAD, false);
    await settle();
    expect(alone).toHaveBeenCalledTimes(1);
    expect(writePin).not.toHaveBeenCalled();
  });

  it("pins the lead alone when every session under it is closed", async () => {
    sessionList([LEAD, child("ref", "reference")]);
    toggle(LEAD, false);
    await settle();
    expect(alone).toHaveBeenCalledTimes(1);
    expect(writePin).not.toHaveBeenCalled();
  });

  it("changes nothing and says so when the family can't be read", async () => {
    mocks.read.mockRejectedValue(new Error("offline"));
    toggle(LEAD, false);
    await settle();
    expect(alone).not.toHaveBeenCalled();
    expect(writePin).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith(
      "Couldn't read the family's sessions, so nothing was pinned. Try again.",
    );
  });

  it("reads once for a double click", async () => {
    sessionList([LEAD, child("a")]);
    toggle(LEAD, false);
    toggle(LEAD, false);
    await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
    // Two slices per read: open and archived.
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });

  describe("asking", () => {
    const question = () => renderHook(() => usePinFamilyQuestion()).result.current;

    beforeEach(() => writeAePinFamily("ask"));

    it("reads the old stored values: on is family, off is ask, nothing is ask", () => {
      window.localStorage.setItem("omnigent:ae-pin-family", "on");
      expect(readAePinFamily()).toBe("family");
      window.localStorage.setItem("omnigent:ae-pin-family", "off");
      expect(readAePinFamily()).toBe("ask");
      window.localStorage.clear();
      expect(readAePinFamily()).toBe("ask");
    });

    it("asks before pinning; the whole family pins every open session", async () => {
      sessionList([LEAD, child("a")]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(question()).toEqual({ action: "pin", title: "lead" }));
      expect(writePin).not.toHaveBeenCalled();
      answerPinFamily("family");
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(alone).not.toHaveBeenCalled();
    });

    it("pins only the parent when asked to", async () => {
      sessionList([LEAD, child("a")]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("parent");
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
      expect(writePin).not.toHaveBeenCalled();
    });

    it("does nothing on Cancel", async () => {
      sessionList([LEAD, child("a")]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("cancel");
      await settle();
      expect(alone).not.toHaveBeenCalled();
      expect(writePin).not.toHaveBeenCalled();
      expect(question()).toBeNull();
    });

    it("asks before unpinning; the whole family unpins, only the parent runs alone", async () => {
      sessionList([LEAD, child("a")]);
      pinned({ lead: 1, a: 2 });
      toggle(LEAD, true);
      await vi.waitFor(() => expect(question()).toEqual({ action: "unpin", title: "lead" }));
      answerPinFamily("family");
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(writePin.mock.calls.map(([w]) => w)).toEqual([
        { id: "lead", pinned: false },
        { id: "a", pinned: false },
      ]);

      resetAePinFamilyForTests();
      writePin.mockClear();
      toggle(LEAD, true);
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("parent");
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
      expect(writePin).not.toHaveBeenCalled();
    });

    it("does not ask for a lead with no open session, or none pinned to unpin", async () => {
      sessionList([LEAD, child("ref", "reference")]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
      expect(question()).toBeNull();

      resetAePinFamilyForTests();
      sessionList([LEAD, child("a")]);
      pinned({ lead: 1 });
      toggle(LEAD, true);
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(2));
      expect(question()).toBeNull();
    });

    it("falls back to the single toggle when the family cannot be read", async () => {
      mocks.read.mockRejectedValue(new Error("offline"));
      toggle(LEAD, false);
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
      expect(mocks.showToast).not.toHaveBeenCalled();
      expect(question()).toBeNull();
    });

    it("shows the newest click's question when an older read lands last", async () => {
      const lead2 = session("lead2");
      const rows = [LEAD, child("a"), lead2, child("b", "working", "lead2")];
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let first = true;
      mocks.read.mockImplementation(async () => {
        const wait = first;
        first = false;
        if (wait) await held;
        return { data: rows, has_more: false, last_id: null };
      });
      const aloneA = vi.fn<() => void>();
      const aloneB = vi.fn<() => void>();
      const click = (target: Conversation, fn: () => void) =>
        aeTogglePinFamily({
          queryClient,
          writePin,
          session: target,
          pinned: false,
          pinCap: 30,
          includeShared: true,
          alone: fn,
        });
      click(LEAD, aloneA);
      click(lead2, aloneB);
      await vi.waitFor(() => expect(question()).toEqual({ action: "pin", title: "lead2" }));
      release();
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(question()).toEqual({ action: "pin", title: "lead2" });
      answerPinFamily("parent");
      await vi.waitFor(() => expect(aloneB).toHaveBeenCalledTimes(1));
      expect(aloneA).not.toHaveBeenCalled();
    });

    it("tells the dialog when the family does not fit, before asking", async () => {
      sessionList([LEAD, child("a"), child("b")]);
      pinned({ x: 1, y: 2 });
      toggle(LEAD, false, 4);
      await vi.waitFor(() =>
        expect(question()).toEqual({
          action: "pin",
          title: "lead",
          familyBlocked: "Needs 3 pin spots, 2 free",
        }),
      );
      answerPinFamily("parent");
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
      expect(writePin).not.toHaveBeenCalled();
    });

    it("lands a family pinned at a drop spot there, children right after the lead", async () => {
      sessionList([LEAD, child("a"), child("b")]);
      const then = vi.fn<() => void>();
      aeTogglePinFamily({
        queryClient,
        writePin,
        session: LEAD,
        pinned: false,
        pinCap: 30,
        includeShared: true,
        alone,
        place: { pinnedAt: 10, before: 11, then },
      });
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("family");
      await vi.waitFor(() => expect(then).toHaveBeenCalledTimes(1));
      const values = writePin.mock.calls.map(([w]) => [w.id, w.pinnedAt]);
      expect(values.map(([id]) => id)).toEqual(["lead", "a", "b"]);
      const [lead, a, b] = values.map(([, v]) => v as number);
      expect(lead).toBe(10);
      expect(a).toBeGreaterThan(10);
      expect(b).toBeGreaterThan(a);
      expect(b).toBeLessThan(11);
    });

    it("says pin spot, not spots, when one is needed", async () => {
      sessionList([LEAD, child("a")]);
      pinned({ x: 1 });
      toggle(LEAD, false, 2);
      await vi.waitFor(() => expect(question()?.familyBlocked).toBe("Needs 2 pin spots, 1 free"));
      answerPinFamily("cancel");
      sessionList([LEAD, child("ref", "reference")]);
      resetAePinFamilyForTests();
      pinned({ a: 1 });
      toggle(LEAD, false, 1);
      await vi.waitFor(() => expect(alone).toHaveBeenCalledTimes(1));
    });

    it("files nothing on Cancel, and a family unpin from a drop leaves no Undo", async () => {
      const onFamily = vi.fn<() => void>();
      sessionList([LEAD, child("a")]);
      pinned({ lead: 1, a: 2 });
      const drop = () =>
        aeTogglePinFamily({
          queryClient,
          writePin,
          session: LEAD,
          pinned: true,
          pinCap: 30,
          includeShared: true,
          alone,
          onFamily,
          quiet: true,
        });
      drop();
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("cancel");
      await settle();
      expect(onFamily).not.toHaveBeenCalled();
      expect(alone).not.toHaveBeenCalled();

      resetAePinFamilyForTests();
      drop();
      await vi.waitFor(() => expect(question()).not.toBeNull());
      answerPinFamily("family");
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(onFamily).toHaveBeenCalledTimes(1);
      expect(mocks.toast).not.toHaveBeenCalled();
    });

    it("does not ask while the setting is family", async () => {
      writeAePinFamily("family");
      sessionList([LEAD, child("a")]);
      toggle(LEAD, false);
      await vi.waitFor(() => expect(writePin).toHaveBeenCalledTimes(2));
      expect(question()).toBeNull();
    });
  });
});
