// @vitest-environment jsdom
/**
 * EBATT-223 Sprint 1: wizard primitives — NextStepCard, StageBadge, getNextStepFor.
 * 7 cases per spec §5 Sprint 1.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import NextStepCard from "@/components/wizard/NextStepCard";
import StageBadge from "@/components/wizard/StageBadge";
import { getNextStepFor } from "@/lib/wizard/recommendations";

const PROJECT = "proj-abc";

describe("wizard Sprint 1 primitives", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
  });

  it("(1) NextStepCard renders for stage 4 and recommends Battery Search", () => {
    const result = getNextStepFor(PROJECT, 4, true, false, false, false, false);
    expect(result).not.toBeNull();
    render(
      <NextStepCard
        projectId={PROJECT}
        fromStage={4}
        recommendedNext={result!.recommendedNext}
        alsoOption={result!.alsoOption}
      />,
    );
    expect(screen.getByTestId("next-step-card")).toBeInTheDocument();
    expect(screen.getByText(/Next: Battery Search/)).toBeInTheDocument();
    const primary = screen.getByTestId("next-step-primary");
    expect(primary).toHaveAttribute(
      "href",
      `/battery-search?projectId=${PROJECT}&from=ieee485`,
    );
    expect(screen.getByTestId("next-step-ai")).toHaveAttribute(
      "href",
      `/ai-assistant?projectId=${PROJECT}&intent=pick-battery`,
    );
  });

  it("(2) sessionStorage dismissal persists across remounts in same session", () => {
    const rec = getNextStepFor(PROJECT, 4, true, false, false, false, false)!.recommendedNext;
    const { unmount } = render(
      <NextStepCard projectId={PROJECT} fromStage={4} recommendedNext={rec} />,
    );
    fireEvent.click(screen.getByTestId("next-step-dismiss"));
    expect(screen.queryByTestId("next-step-card")).not.toBeInTheDocument();
    unmount();
    cleanup();
    render(<NextStepCard projectId={PROJECT} fromStage={4} recommendedNext={rec} />);
    expect(screen.queryByTestId("next-step-card")).not.toBeInTheDocument();
  });

  it("(3) card re-appears after sessionStorage clears (new session simulation)", () => {
    const rec = getNextStepFor(PROJECT, 4, true, false, false, false, false)!.recommendedNext;
    const { unmount } = render(
      <NextStepCard projectId={PROJECT} fromStage={4} recommendedNext={rec} />,
    );
    fireEvent.click(screen.getByTestId("next-step-dismiss"));
    unmount();
    cleanup();
    window.sessionStorage.clear();
    render(<NextStepCard projectId={PROJECT} fromStage={4} recommendedNext={rec} />);
    expect(screen.getByTestId("next-step-card")).toBeInTheDocument();
  });

  it("(4) 'or also' option renders when alsoOption is provided (post-battery branching)", () => {
    const result = getNextStepFor(PROJECT, 5, true, false, true, false, false);
    expect(result?.alsoOption).toBeDefined();
    render(
      <NextStepCard
        projectId={PROJECT}
        fromStage={5}
        recommendedNext={result!.recommendedNext}
        alsoOption={result!.alsoOption}
      />,
    );
    const also = screen.getByTestId("next-step-also");
    expect(also).toBeInTheDocument();
    expect(also).toHaveAttribute("href", `/design-studio?projectId=${PROJECT}`);
  });

  it("(5) stage 10 returns null (no card)", () => {
    expect(getNextStepFor(PROJECT, 10, true, true, true, true, true)).toBeNull();
  });

  it("(6) StageBadge color bands map correctly across all stages", () => {
    const cases: Array<{ stage: number; band: string }> = [
      { stage: 1, band: "bg-gray-100" },
      { stage: 3, band: "bg-gray-100" },
      { stage: 4, band: "bg-blue-100" },
      { stage: 5, band: "bg-blue-100" },
      { stage: 9, band: "bg-green-100" },
      { stage: 10, band: "bg-purple-100" },
    ];
    for (const { stage, band } of cases) {
      cleanup();
      render(<StageBadge stage={stage} />);
      const pill = screen.getByTestId("stage-badge");
      expect(pill).toHaveTextContent(`Stage ${stage} of 10`);
      expect(pill.className).toContain(band);
    }
  });

  it("(7) getNextStepFor is pure, honors §2.3 mapping + H₂ Zones tiebreaker", () => {
    // Pure: same inputs → same outputs.
    const a = getNextStepFor(PROJECT, 4, true, false, false, false, false);
    const b = getNextStepFor(PROJECT, 4, true, false, false, false, false);
    expect(a).toEqual(b);

    // Stage 4 + IEEE 485 only → Battery Search.
    expect(a?.recommendedNext.title).toBe("Battery Search");

    // Stage 4 + H₂ Vent only → H₂ Zones with Room Layout 2D as also-option.
    const h2Only = getNextStepFor(PROJECT, 4, false, true, false, false, false);
    expect(h2Only?.recommendedNext.title).toBe("H₂ Zones");
    expect(h2Only?.alsoOption?.title).toBe("Room Layout 2D");

    // Tiebreaker: both IEEE 485 + H₂ Vent saved → prefer H₂ Zones.
    const both = getNextStepFor(PROJECT, 4, true, true, false, false, false);
    expect(both?.recommendedNext.title).toBe("H₂ Zones");

    // Stage 5 → Room Layout 2D, also-option Room Layout 3D.
    const stage5 = getNextStepFor(PROJECT, 5, true, false, true, false, false);
    expect(stage5?.recommendedNext.title).toBe("Room Layout 2D");
    expect(stage5?.alsoOption?.title).toBe("Room Layout 3D");

    // Stage 9 → Generate Pro Package, no also-option.
    const stage9 = getNextStepFor(PROJECT, 9, true, true, true, true, true);
    expect(stage9?.recommendedNext.title).toBe("Generate Pro Package");
    expect(stage9?.alsoOption).toBeUndefined();
    // EBATT-551 (D4): the design-package intent is withdrawn.
    expect(stage9?.recommendedNext.intent).toBeUndefined();
  });
});
