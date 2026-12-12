// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import StageRail from "../StageRail";
import type { PhaseRollup } from "@/lib/project-workspace/aggregate";

/**
 * Deterministic six-phase fixture spanning every `PhaseStatus`:
 * E1 complete (2/2), E2 in-progress (1/2), E3 stale (1/2),
 * E4/E5/E6 not-started. No random data, no time-dependence.
 */
const ROLLUPS: PhaseRollup[] = [
  { phase: "E1", status: "complete", completeCount: 2, totalCount: 2 },
  { phase: "E2", status: "in-progress", completeCount: 1, totalCount: 2 },
  { phase: "E3", status: "stale", completeCount: 1, totalCount: 2 },
  { phase: "E4", status: "not-started", completeCount: 0, totalCount: 1 },
  { phase: "E5", status: "not-started", completeCount: 0, totalCount: 2 },
  { phase: "E6", status: "not-started", completeCount: 0, totalCount: 1 },
];

afterEach(cleanup);

describe("StageRail", () => {
  it("renders six pills carrying data-phase E1..E6 in order", () => {
    const { container } = render(<StageRail projectId="p1" rollups={ROLLUPS} />);
    const pills = container.querySelectorAll("[data-phase]");
    expect(pills).toHaveLength(6);
    expect(Array.from(pills).map((p) => p.getAttribute("data-phase"))).toEqual([
      "E1",
      "E2",
      "E3",
      "E4",
      "E5",
      "E6",
    ]);
  });

  it("styles the complete phase pill with the emerald status token", () => {
    const { container } = render(<StageRail projectId="p1" rollups={ROLLUPS} />);
    const completePill = container.querySelector('[data-phase="E1"]');
    expect(completePill).not.toBeNull();
    expect(completePill?.getAttribute("data-status")).toBe("complete");
    expect(completePill?.className).toContain("emerald-500/15");
  });

  it("renders each pill's completeCount/totalCount", () => {
    const { container } = render(<StageRail projectId="p1" rollups={ROLLUPS} />);
    expect(
      container.querySelector('[data-phase="E1"]')?.textContent,
    ).toContain("2/2");
    expect(
      container.querySelector('[data-phase="E2"]')?.textContent,
    ).toContain("1/2");
  });

  it("links each pill to its in-page #phase-{key} anchor", () => {
    const { container } = render(<StageRail projectId="p1" rollups={ROLLUPS} />);
    expect(
      container.querySelector('[data-phase="E4"]')?.getAttribute("href"),
    ).toBe("#phase-E4");
    expect(
      container.querySelector('[data-phase="E1"]')?.getAttribute("href"),
    ).toBe("#phase-E1");
  });
});
