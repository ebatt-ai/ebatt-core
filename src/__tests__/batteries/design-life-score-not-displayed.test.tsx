// @vitest-environment jsdom
/**
 * EBATT-524 Sprint 1 — the retired design-life score and weight are not drawn
 * (ADR-0009 §Decision; plan P05). Every surface is fed BOTH shapes: the engine
 * stops emitting the keys in Sprint 3, but D1 rows, stored chat tool outputs and
 * the 300 s AI_CACHE window keep delivering them (SPEC §2.5, §9.3).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import {
  AdvancedBatterySearchCard,
  RecommendBatteriesCard,
  type AdvancedBatterySearchOutput,
  type RecommendBatteriesOutput,
} from "@/components/ai/cards/battery-cards";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";

afterEach(() => cleanup());

const SCORE = { composite: 82, capacityFit: 90, dischargeRateAdequacy: 80, weightEfficiency: 70 };
/** Non-fresh on purpose: a nested variable may carry the extra key under both type states. */
const LEGACY_SCORE = { ...SCORE, designLife: 85 };
const WEIGHTS = { capacityFit: 7 / 16, dischargeRate: 5 / 16, weightEfficiency: 4 / 16, source: "default" };
const LEGACY_WEIGHTS = { ...WEIGHTS, designLife: 0 };
const DISCLOSURE = "Design life: 12 years.";

/** The label is gone, and no bar or percentage rendered an undefined value. */
function expectNoDesignLifeScore(container: HTMLElement): void {
  expect(screen.queryByText("Design life")).toBeNull();
  expect(screen.queryByText(/^Life:/)).toBeNull();
  expect(container.textContent).not.toMatch(/NaN/);
}

const NOOP = (): void => {};
const CONFIGURATION = {
  cellsInSeries: 24,
  stringsInParallel: 1,
  totalUnits: 24,
  totalWeightKg: 1680,
  providedCapacityAh: 1000,
  capacityMarginPercent: 11.1,
};
const SHAPES = [
  { shape: "current", score: SCORE, weights: WEIGHTS },
  { shape: "legacy", score: LEGACY_SCORE, weights: LEGACY_WEIGHTS },
];

// --- BatterySelectionResults (IEEE 485 calculator) ----------------------------

function battery(id: number, modelName: string): Record<string, unknown> {
  return {
    id,
    manufacturer: "EverExceed",
    model_name: modelName,
    product_range: "OPzV Series",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 1000,
    weight_kg: 70,
    dimensions: { length_mm: 233, width_mm: 210, height_mm: 686 },
    design_life_years: 12,
  };
}

function renderSelection(score: typeof SCORE): HTMLElement {
  const fixture = {
    recommendation: { battery: battery(1, "REC-MODEL-NAME"), score, configuration: CONFIGURATION, reasoning: [DISCLOSURE] },
    alternatives: [{ battery: battery(2, "ALT-MODEL-NAME"), score, configuration: CONFIGURATION, reasoning: [] }],
    excluded: [],
    metadata: {
      criteriaUsed: { requiredCapacityAh: 900, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      candidatesEvaluated: 40,
      candidatesFiltered: 12,
      processingTimeMs: 7,
      voltageConfigurationsConsidered: [48],
    },
  };
  const { container } = render(
    <BatterySelectionResults
      // Wire data, cast once: useIEEE485CalculatorState assigns `data.result`
      // without re-validating, so the component's real input is JSON of either
      // shape — and before Sprint 3 a current-shape score lacks a required key.
      result={fixture as unknown as SelectionResult}
      loading={false}
      error={null}
      onSelectBattery={NOOP}
      onRetry={NOOP}
    />,
  );
  return container;
}

describe("BatterySelectionResults — no design-life score (EBATT-524)", () => {
  it.each(SHAPES)("should not draw a design-life bar on the calculator results ($shape shape)", ({ score }) => {
    const container = renderSelection(score);
    expect(screen.getByText("Capacity fit")).toBeInTheDocument();
    expect(screen.getByText("Discharge rate")).toBeInTheDocument();
    expect(screen.getByText("Weight efficiency")).toBeInTheDocument();
    expectNoDesignLifeScore(container);
  });

  it("should not draw a design-life bar on an expanded alternative (legacy shape)", () => {
    const container = renderSelection(LEGACY_SCORE);
    fireEvent.click(screen.getByRole("button", { name: /ALT-MODEL-NAME/ }));
    expect(screen.getAllByText("Capacity fit")).toHaveLength(2);
    expectNoDesignLifeScore(container);
  });

  it("should still disclose design life in the reasoning", () => {
    renderSelection(SCORE);
    fireEvent.click(screen.getByRole("button", { name: /Why this battery\?/ }));
    expect(screen.getByText(/Design life: 12 years\./)).toBeInTheDocument();
  });
});

// --- AI chat cards -------------------------------------------------------------

function recommendOutput(score: typeof SCORE): RecommendBatteriesOutput {
  return {
    recommendation: {
      battery: { id: 1, model_name: "REC-MODEL-NAME", chemistry: "VRLA", nominal_voltage: 2, nominal_capacity_ah: 1000, manufacturer: "EverExceed" },
      score,
      configuration: CONFIGURATION,
      reasoning: [DISCLOSURE],
    },
    alternatives: [],
    metadata: { candidatesEvaluated: 40, candidatesFiltered: 12, processingTimeMs: 7, voltageConfigurationsConsidered: [48] },
  };
}

describe("RecommendBatteriesCard — no design-life score (EBATT-524)", () => {
  it.each(SHAPES)("should draw three bars and keep the disclosure ($shape shape)", ({ score }) => {
    const { container } = render(<RecommendBatteriesCard data={recommendOutput(score)} />);
    expect(screen.getByText("Capacity fit")).toBeInTheDocument();
    expect(screen.getByText("Discharge rate")).toBeInTheDocument();
    expect(screen.getByText("Weight")).toBeInTheDocument();
    expectNoDesignLifeScore(container);
    expect(screen.getByText(/Design life: 12 years\./)).toBeInTheDocument();
  });
});

describe("AdvancedBatterySearchCard — no Life: weight (EBATT-524)", () => {
  it.each(SHAPES)("should show a three-term weight profile ($shape shape)", ({ score, weights }) => {
    const data: AdvancedBatterySearchOutput = {
      ...recommendOutput(score),
      applicationContext: { appliedWeights: weights, temperatureNotes: [] },
    };
    const { container } = render(<AdvancedBatterySearchCard data={data} />);
    expect(container.textContent).toContain("Capacity: 44%");
    expect(container.textContent).toContain("Discharge: 31%");
    expect(container.textContent).toContain("Weight: 25%");
    expectNoDesignLifeScore(container);
  });
});
