// @vitest-environment jsdom
/**
 * EBATT-976 Sprint 2 (A3) — the shipped assistant card shows no discharge score
 * bar or figure for a flagged catalogue battery: the recommendation replaces the
 * bar with one warning row, and an alternative carries one warning line. With no
 * `dataQuality` the card renders exactly as before.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  RecommendBatteriesCard,
  type RankedBatteryResult,
  type RecommendBatteriesOutput,
} from "@/components/ai/cards/battery-cards";
import type { SelectionCounts } from "@/lib/batteries/selection-schemas";

afterEach(() => cleanup());

const ROW = "Not confirmed: catalogue data under review";
const LINE = "Discharge rate not confirmed: catalogue data under review";

const CONFIGURATION = {
  cellsInSeries: 54,
  stringsInParallel: 2,
  totalUnits: 108,
  totalWeightKg: 3360,
  providedCapacityAh: 600,
  capacityMarginPercent: 88.1,
};
const SCORE = { composite: 98.77, capacityFit: 97.18, dischargeRateAdequacy: 100, weightEfficiency: 100 };
const FLAG = { code: "catalogue_rate_exceeds_rated_capacity", detail: "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min." };
const COUNTS: SelectionCounts = {
  candidatesEvaluated: 76,
  candidatesFiltered: 35,
  candidatesInRange: 35,
  candidatesChecked: 30,
  candidatesQualified: 2,
  candidatesExcluded: 28,
};

function battery(id: number, modelName: string) {
  return {
    id,
    manufacturer: "EverExceed",
    model_name: modelName,
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 350,
  };
}

function ranked(modelName: string, withFlag: boolean): RankedBatteryResult {
  return {
    battery: battery(1, modelName),
    score: SCORE,
    configuration: CONFIGURATION,
    reasoning: ["Discharge adequacy could not be confirmed."],
    ...(withFlag ? { dataQuality: FLAG } : {}),
  };
}

function output(recommendation: RankedBatteryResult | null, alternatives: RankedBatteryResult[]): RecommendBatteriesOutput {
  return {
    recommendation,
    alternatives,
    metadata: { ...COUNTS, processingTimeMs: 12, voltageConfigurationsConsidered: [2] },
  };
}

function widthBars(container: HTMLElement): number {
  return container.querySelectorAll('[style*="width"]').length;
}

describe("RecommendBatteriesCard data quality (EBATT-976)", () => {
  it("should replace the discharge bar with the warning row on a flagged recommendation", () => {
    const { container } = render(<RecommendBatteriesCard data={output(ranked("RA976-FLAGGED", true), [])} />);
    expect(container.textContent).toContain(ROW);
    expect(container.textContent).not.toMatch(/Discharge rate\s*\d/);
    expect(widthBars(container)).toBe(2);
  });

  it("should show the one-line caveat on a flagged alternative", () => {
    const { container } = render(
      <RecommendBatteriesCard data={output(ranked("RA976-CLEAN", false), [ranked("RA976-FLAGGED", true)])} />,
    );
    expect(container.textContent).toContain(LINE);
    // The clean recommendation keeps its bar and figure.
    expect(container.textContent).toMatch(/Discharge rate\s*100/);
    expect(widthBars(container)).toBe(3);
  });

  it("should render a clean recommendation exactly as before", () => {
    const { container } = render(<RecommendBatteriesCard data={output(ranked("RA976-CLEAN", false), [])} />);
    expect(container.textContent).toMatch(/Discharge rate\s*100/);
    expect(container.textContent).not.toContain(ROW);
    expect(container.textContent).not.toContain(LINE);
    expect(widthBars(container)).toBe(3);
  });
});
