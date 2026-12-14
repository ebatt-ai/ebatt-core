// @vitest-environment jsdom
/**
 * EBATT-990 Sprint 1 — the assistant's alternatives row (`RankedBatteryRow`)
 * shows the tool-supplied `rating_note`; a battery without the field renders
 * nothing (old-shape / KV-cached results keep parsing and rendering as before).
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

const NOTE =
  "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.";
const CONFIGURATION = {
  cellsInSeries: 6,
  stringsInParallel: 1,
  totalUnits: 6,
  totalWeightKg: 30,
  providedCapacityAh: 100,
  capacityMarginPercent: 0,
};
const SCORE = { composite: 98.77, capacityFit: 97.18, dischargeRateAdequacy: 100, weightEfficiency: 100 };
const COUNTS: SelectionCounts = {
  candidatesEvaluated: 2,
  candidatesFiltered: 0,
  candidatesInRange: 2,
  candidatesChecked: 2,
  candidatesQualified: 2,
  candidatesExcluded: 0,
};

function ranked(modelName: string, ratingNote?: string): RankedBatteryResult {
  return {
    battery: {
      id: 1,
      manufacturer: "EverExceed",
      model_name: modelName,
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      ...(ratingNote === undefined ? {} : { rating_note: ratingNote }),
    },
    score: SCORE,
    configuration: CONFIGURATION,
    reasoning: ["Provides 0% capacity margin with a single string of 6 cells."],
  };
}

function output(recommendation: RankedBatteryResult | null, alternatives: RankedBatteryResult[]): RecommendBatteriesOutput {
  return {
    recommendation,
    alternatives,
    metadata: { ...COUNTS, processingTimeMs: 3, voltageConfigurationsConsidered: [12] },
  };
}

describe("RecommendBatteriesCard off-reference rating note (EBATT-990)", () => {
  it("should show an alternative's rating_note in its ranked row", () => {
    const { container } = render(
      <RecommendBatteriesCard data={output(ranked("REC-CLEAN"), [ranked("ALT-20H", NOTE)])} />,
    );
    expect(container.textContent).toContain(NOTE);
  });

  it("should render nothing when the battery carries no rating_note", () => {
    const { container } = render(
      <RecommendBatteriesCard data={output(ranked("REC-CLEAN"), [ranked("ALT-CLEAN")])} />,
    );
    expect(container.textContent).not.toContain(NOTE);
    expect(container.textContent).not.toContain("compared on the printed rating");
  });
});
