import { beforeEach, describe, expect, it, vi } from "vitest";
import { aeSessionDoneText, markAeSessionDone } from "@/lib/aeSessionDone";
import { authenticatedFetch } from "@/lib/identity";
import type * as Identity from "@/lib/identity";

vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof Identity>()),
  authenticatedFetch: vi.fn(),
}));

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("markAeSessionDone", () => {
  beforeEach(() => vi.mocked(authenticatedFetch).mockReset());

  it("posts to the done route with no body and answers what the server said", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(answer({ status: "review", asked: true }));
    await expect(markAeSessionDone("conv a")).resolves.toEqual({ status: "review", asked: true });
    expect(authenticatedFetch).toHaveBeenCalledWith("/v1/ae/sessions/conv%20a/done", {
      method: "POST",
    });
  });

  it("throws with the server's reason", async () => {
    const error = { message: "marking the session done failed: 403" };
    vi.mocked(authenticatedFetch).mockResolvedValue(answer({ error }, 502));
    await expect(markAeSessionDone("s1")).rejects.toThrow("marking the session done failed: 403");
  });

  it("throws with the status line when the body gives no reason", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(new Response("<html>", { status: 502 }));
    await expect(markAeSessionDone("s1")).rejects.toThrow("502");
  });
});

describe("aeSessionDoneText", () => {
  it("says whether the cleanup question went", () => {
    expect(aeSessionDoneText({ status: "review", asked: true })).toBe(
      "Session marked done. Its slot is free. It will ask before cleaning up.",
    );
    expect(aeSessionDoneText({ status: "reference", asked: false, reason: "already-done" })).toBe(
      "Session marked done. Its slot is free.",
    );
    expect(aeSessionDoneText({ status: "review", asked: false, reason: "503" })).toBe(
      "Session marked done. Its slot is free. The cleanup question did not send.",
    );
  });
});
