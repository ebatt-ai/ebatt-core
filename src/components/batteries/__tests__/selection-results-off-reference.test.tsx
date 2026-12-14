// @vitest-environment jsdom
/**
 * EBATT-990 Sprint 1 — the IEEE 485 calculator results disclose a non-10-hour
 * printed rating beside "Capacity margin" in the always-visible top card and in
 * the expanded alternative body. A 10-hour fixture shows neither.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";
import type { RatingBasis } from "@/lib/batteries/schemas";

afterEach(() => cleanup());

const NOTE =
  "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.";
const NOOP = (): void => {};
const SCORE = { composite: 70, capacityFit: 100, dischargeRateAdequacy: 90, weightEfficiency: 60 };
const CONFIGURATION = {
  cellsInSeries: 6,
  stringsInParallel: 1,
  totalUnits: 6,
  totalWeightKg: 30,
  providedCapacityAh: 100,
  capacityMarginPercent: 0,
};
const BASIS_20H: RatingBasis = { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 };
const BASIS_10H: RatingBasis = { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 };

function entry(id: number, modelName: string, basis: RatingBasis) {
  return {
    battery: {
      id,
      manufacturer: "EverExceed",
      model_name: modelName,
      product_range: "EE Deep Cycle Gel Range",
      chemistry: "VRLA",
      nominal_voltage: 12,
      cell_count: 6,
      nominal_capacity_ah: 100,
      weight_kg: 30,
      dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
      design_life_years: 12,
      rating_basis: basis,
    },
    score: SCORE,
    configuration: CONFIGURATION,
    reasoning: ["Provides 0% capacity margin with a single string of 6 cells."],
  };
}

function renderResults(recommendationBasis: RatingBasis, alternativeBasis: RatingBasis) {
  const fixture = {
    recommendation: entry(1, "REC-MODEL-NAME", recommendationBasis),
    alternatives: [entry(2, "ALT-MODEL-NAME", alternativeBasis)],
    excluded: [],
    metadata: {
      criteriaUsed: {
        requiredCapacityAh: 100,
        systemVoltage: 12,
        chemistry: "VRLA",
        dischargeTimeMinutes: 60,
        maxResults: 5,
      },
      candidatesEvaluated: 2,
      candidatesFiltered: 0,
      processingTimeMs: 1,
      voltageConfigurationsConsidered: [12],
    },
  };
  return render(
    <BatterySelectionResults
      result={fixture as unknown as SelectionResult}
      loading={false}
      error={null}
      onSelectBattery={NOOP}
      onRetry={NOOP}
    />,
  );
}

describe("BatterySelectionResults off-reference rating disclosure (EBATT-990)", () => {
  it("should show the note beside Capacity margin on the top card", () => {
    renderResults(BASIS_20H, BASIS_20H);
    expect(screen.getByText("Rating basis")).toBeInTheDocument();
    // Top card plus the collapsed alternative is hidden; only the top card shows it.
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
  });

  it("should show the note in the expanded alternative body after the click", () => {
    renderResults(BASIS_10H, BASIS_20H);
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /ALT-MODEL-NAME/ }));
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("should show neither for a 10-hour fixture", () => {
    renderResults(BASIS_10H, BASIS_10H);
    fireEvent.click(screen.getByRole("button", { name: /ALT-MODEL-NAME/ }));
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.queryByText("Rating basis")).toBeNull();
  });
});
