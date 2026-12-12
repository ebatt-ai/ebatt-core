// @vitest-environment jsdom
/**
 * EBATT-526 Sprint 5 — DesignLifeNotice alone (spec §5 Sprint 5, cases 1-5).
 * Reason and summary strings are copied from design-life-constraint.ts.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import DesignLifeNotice from "@/components/batteries/DesignLifeNotice";
import {
  MAX_RENDERED_EXCLUSIONS,
  type ExcludedCandidateView,
} from "@/components/batteries/ExcludedCandidatesPanel";
import { EXCLUSION_CAUSES } from "@/lib/batteries/selection-schemas";

const SUMMARY =
  "Your 20-year design-life requirement: 3 of 4 candidates meet it (1 below, 0 with no published design life); 1 excluded.";
const BELOW_REASON = "Design life 12 years is below your 20-year design-life requirement.";
const ABSENT_REASON =
  "No design life is published, so it cannot be shown to meet your 20-year design-life requirement.";
const DISCHARGE_REASON = "Discharge rate is below the required load.";

const BELOW: ExcludedCandidateView = {
  manufacturer: "Fixture Co",
  modelName: "SHORT-12Y",
  cause: "design_life_below_required",
  reason: BELOW_REASON,
};
const ABSENT: ExcludedCandidateView = {
  manufacturer: "Fixture Co",
  modelName: "NOLIFE",
  cause: "design_life_data_absent",
  reason: ABSENT_REASON,
};
const DISCHARGE: ExcludedCandidateView = {
  manufacturer: "Other Co",
  modelName: "WEAK-1",
  cause: "discharge_below_required",
  reason: DISCHARGE_REASON,
};

describe("DesignLifeNotice (EBATT-526 Sprint 5)", () => {
  afterEach(cleanup);

  it("should render nothing when the assessment is absent, even with design-life exclusions", () => {
    const { container } = render(<DesignLifeNotice assessment={undefined} excluded={[BELOW, ABSENT]} />);
    expect(container.firstChild).toBeNull();
  });

  it("should render the engine summary verbatim with no list when nothing was excluded", () => {
    const { container } = render(<DesignLifeNotice assessment={{ summary: SUMMARY }} excluded={[]} />);
    expect(screen.getByText(SUMMARY)).toBeInTheDocument();
    expect(screen.getByTestId("design-life-notice")).toHaveTextContent(SUMMARY);
    expect(container.querySelector("ul")).toBeNull();
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it("should list only the design-life exclusions, with manufacturer, model and reason", () => {
    render(<DesignLifeNotice assessment={{ summary: SUMMARY }} excluded={[BELOW, ABSENT, DISCHARGE]} />);
    expect(screen.getByText("Fixture Co SHORT-12Y")).toBeInTheDocument();
    expect(screen.getByText(BELOW_REASON)).toBeInTheDocument();
    expect(screen.getByText("Fixture Co NOLIFE")).toBeInTheDocument();
    expect(screen.getByText(ABSENT_REASON)).toBeInTheDocument();
    expect(screen.queryByText(/WEAK-1/)).toBeNull();
    expect(screen.queryByText(DISCHARGE_REASON)).toBeNull();
    // Drift pin: the notice hand-copies these two causes from the schema.
    expect(EXCLUSION_CAUSES).toEqual(expect.arrayContaining(["design_life_below_required", "design_life_data_absent"]));
  });

  it("should cap the rows at MAX_RENDERED_EXCLUSIONS and count the rest", () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...BELOW, modelName: `MODEL-${i + 1}` }));
    const { container } = render(<DesignLifeNotice assessment={{ summary: SUMMARY }} excluded={seven} />);
    expect(container.querySelectorAll("li").length).toBe(MAX_RENDERED_EXCLUSIONS);
    expect(screen.getByText("… and 2 more")).toBeInTheDocument();
    expect(screen.queryByText(/MODEL-6/)).toBeNull();
  });

  it("should keep the EBATT-524 invariant: no exact 'Design life' text and no 'Life:' label", () => {
    const { container } = render(<DesignLifeNotice assessment={{ summary: SUMMARY }} excluded={[BELOW, ABSENT]} />);
    expect(screen.queryByText("Design life")).toBeNull();
    expect(screen.queryByText(/^Life:/)).toBeNull();
    expect(container.textContent).not.toMatch(/NaN|undefined/);
  });
});
