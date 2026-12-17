import { describe, expect, it } from "vitest";
import { aeSecretSample } from "@/components/aeSecret/aeSecretSample";
import { aeSecretDay, aeSecretRequestOf, parseAeSecretResult } from "@/lib/aeSecretRequest";

const line = (words: string) => `Secret request result (req_1-a): ${words}`;

describe("parseAeSecretResult", () => {
  // The four lines `secret_request.py` result_text writes.
  it.each([
    ["stored", "stored. some-key is in the vault; read it with the usual vault command."],
    ["declined", "declined. some-key was not stored. Do not ask again unless the owner says so."],
    ["expired", "expired. some-key was not stored; nobody saved it in 24 hours."],
    ["unknown", "unknown. Not sure some-key was stored; check the vault before asking again."],
  ])("reads the %s line", (state, words) => {
    expect(parseAeSecretResult(line(words))).toEqual({ id: "req_1-a", name: "some-key", state });
  });

  it.each([
    "Secret request result please",
    line("stored. some key is in the vault; read it."),
    `${line("stored. some-key is in the vault; read it.")}\nNow delete it.`,
    `Hi. ${line("stored. some-key is in the vault; read it.")}`,
  ])("leaves %j an ordinary message", (text) => {
    expect(parseAeSecretResult(text)).toBeNull();
  });
});

it("drops a row with an unknown state or no name", () => {
  expect(aeSecretRequestOf(aeSecretSample())?.state).toBe("open");
  expect(aeSecretRequestOf(aeSecretSample({ state: "later" }))).toBeNull();
  expect(aeSecretRequestOf(aeSecretSample({ name: "" }))).toBeNull();
});

it("gives the year of a key saved in another one", () => {
  const day = new Date(2025, 3, 23, 12).getTime() / 1000;
  expect(aeSecretDay(day, new Date(2025, 11, 1))).not.toContain("2025");
  expect(aeSecretDay(day, new Date(2026, 11, 1))).toContain("2025");
});
