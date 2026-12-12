// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import NextStepHint from "../NextStepHint";
import type { NextStep } from "@/lib/project-workspace/aggregate";
import {
  computePhaseStatuses,
  computeNextStep,
} from "@/lib/project-workspace/aggregate";
import type { WorkflowStage, StageStatus } from "@/lib/project-context/types";

/** A concrete E2 NextStep literal (mirrors PHASE_META.E2.primaryAction). */
const E2_NEXT: NextStep = {
  phase: "E2",
  label: "Open sizing calculator",
  href: (id) => `/tools/ieee-485-battery-sizing?projectId=${id}`,
};

afterEach(cleanup);

describe("NextStepHint", () => {
  it("renders the CTA anchor carrying the next phase's projectId href and label", () => {
    const { getByTestId } = render(
      <NextStepHint projectId="proj-1" nextStep={E2_NEXT} />,
    );
    const hint = getByTestId("next-step-hint");
    expect(hint).toBeInTheDocument();
    expect(hint.getAttribute("data-phase")).toBe("E2");
    const cta = getByTestId("next-step-cta");
    expect(cta.getAttribute("href")).toBe(
      "/tools/ieee-485-battery-sizing?projectId=proj-1",
    );
    expect(cta.textContent).toBe("Open sizing calculator");
    // Names the phase (PHASE_META.E2.label === "Electrical").
    expect(hint.textContent).toContain("Electrical");
  });

  it("renders nothing when nextStep is null (every phase complete)", () => {
    const { queryByTestId } = render(
      <NextStepHint projectId="proj-1" nextStep={null} />,
    );
    expect(queryByTestId("next-step-hint")).toBeNull();
  });

  it("wires the Sprint-1 lib end-to-end: stages 1-3 complete surface E2 as next", () => {
    // Stages 1,2 (E1) + 3 (E2 partial) complete; stage 4 (E2) not-started, rest
    // not-started → first non-complete phase in PHASE_ORDER is E2 (Electrical).
    const stageStatuses = {
      1: "complete",
      2: "complete",
      3: "complete",
      4: "not-started",
      5: "not-started",
      6: "not-started",
      7: "not-started",
      8: "not-started",
      9: "not-started",
      10: "not-started",
    } as Record<WorkflowStage, StageStatus>;
    const nextStep = computeNextStep(computePhaseStatuses(stageStatuses));
    const { getByTestId } = render(
      <NextStepHint projectId="proj-1" nextStep={nextStep} />,
    );
    expect(getByTestId("next-step-hint").getAttribute("data-phase")).toBe("E2");
  });
});
