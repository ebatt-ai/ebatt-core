// @vitest-environment jsdom
/**
 * EBATT-976 Sprint 2 (A3) — the IEEE 485 calculator results replace the discharge
 * bar with the warning row on a flagged recommendation, and with the same row in
 * the expanded alternative body. A clean fixture renders as before.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";

afterEach(() => cleanup());

const ROW = "Not confirmed: catalogue data under review";
const NOOP = (): void => {};
const SCORE = { composite: 98.77, capacityFit: 97.18, dischargeRateAdequacy: 100, weightEfficiency: 100 };
const FLAG = { code: "catalogue_rate_exceeds_rated_capacity", detail: "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min." };
const CONFIGURATION = {
  cellsInSeries: 54,
  stringsInParallel: 1,
  totalUnits: 54,
  totalWeightKg: 1575,
  providedCapacityAh: 350,
  capacityMarginPercent: 9.717868,
};

function battery(id: number, modelName: string): Record<string, unknown> {
  return {
    id,
    manufacturer: "EverExceed",
    model_name: modelName,
    product_range: "OPzV Series",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 350,
    weight_kg: 29.1667,
    dimensions: { length_mm: 233, width_mm: 210, height_mm: 686 },
    design_life_years: 12,
  };
}

function entry(id: number, modelName: string, withFlag: boolean) {
  return {
    battery: battery(id, modelName),
    score: SCORE,
    configuration: CONFIGURATION,
    reasoning: [withFlag ? "Discharge adequacy could not be confirmed." : "Discharge rate meets the 123.2A peak current requirement."],
    ...(withFlag ? { dataQuality: FLAG } : {}),
  };
}

function renderResults(recommendationFlagged: boolean, alternativeFlagged: boolean) {
  const fixture = {
    recommendation: entry(1, "REC-MODEL-NAME", recommendationFlagged),
    alternatives: [entry(2, "ALT-MODEL-NAME", alternativeFlagged)],
    excluded: [],
    metadata: {
      criteriaUsed: { requiredCapacityAh: 319, systemVoltage: 108, chemistry: "VRLA", dischargeTimeMinutes: 480, maxResults: 5 },
      candidatesEvaluated: 6,
      candidatesFiltered: 0,
      processingTimeMs: 7,
      voltageConfigurationsConsidered: [2],
    },
  };
  const { container } = render(
    <BatterySelectionResults
      result={fixture as unknown as SelectionResult}
      loading={false}
      error={null}
      onSelectBattery={NOOP}
      onRetry={NOOP}
    />,
  );
  return container;
}

function widthBars(container: HTMLElement): number {
  return container.querySelectorAll('[style*="width"]').length;
}

describe("BatterySelectionResults data quality (EBATT-976)", () => {
  it("should replace the discharge bar on a flagged recommendation", () => {
    const container = renderResults(true, false);
    expect(screen.getByText(ROW)).toBeInTheDocument();
    expect(screen.getByText("Discharge rate")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Discharge rate\s*\d/);
    // Only the recommendation is rendered closed: its two surviving bars.
    expect(widthBars(container)).toBe(2);
  });

  it("should show the row in the expanded alternative body", () => {
    const container = renderResults(false, true);
    // The clean recommendation keeps its bar and figure while closed.
    expect(container.textContent).toMatch(/Discharge rate\s*100/);
    expect(widthBars(container)).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: /ALT-MODEL-NAME/ }));
    expect(screen.getByText(ROW)).toBeInTheDocument();
    // The expanded alternative contributes its two surviving bars.
    expect(widthBars(container)).toBe(5);
  });

  it("should render a clean result exactly as before", () => {
    const container = renderResults(false, false);
    expect(container.textContent).toMatch(/Discharge rate\s*100/);
    expect(container.textContent).not.toContain(ROW);
    expect(widthBars(container)).toBe(3);
  });
});
