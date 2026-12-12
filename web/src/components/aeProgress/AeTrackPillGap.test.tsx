// W7: on a phone the "N on you" pill keeps clear space above the thin progress line.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AeProgressTrack } from "@/components/aeProgress/AeProgressTrack";
import { parseAeProgress } from "@/lib/aeProgress";
import { AE_PROGRESS_PLAN_SAMPLE } from "./aeProgressSample";

describe("W7: the pill and the line", () => {
  it("ends the row 8 px up and draws a 16 px pill under 200 px, 4 px above the line", () => {
    const view = parseAeProgress(AE_PROGRESS_PLAN_SAMPLE)!;
    render(<AeProgressTrack view={view} nowMs={0} onYou={2} open={false} onClick={() => {}} />);
    const pill = screen.getByTestId("ae-progress-on-you");
    expect(pill.className).toContain("@max-[200px]:leading-[14px]");
    expect(pill.parentElement!.className).toContain("@max-[200px]:pb-2");
    expect(screen.getByTestId("ae-progress-line").className).toContain("bottom-px");
  });
});
