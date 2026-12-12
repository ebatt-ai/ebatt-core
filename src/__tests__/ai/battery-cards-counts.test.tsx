// @vitest-environment jsdom
/**
 * EBATT-956 Sprint 3 — the recommendation card and footer state four counts
 * that add up, fall back to the legacy line for pre-spec metadata, and offer no
 * "Size recommended battery" action when nothing qualifies (spec cases 5–9).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  RecommendBatteriesCard,
  type RecommendBatteriesOutput,
} from "@/components/ai/cards/battery-cards";
import { ToolActionFooter } from "@/components/ai/cards/tool-action-footer";
import type { SelectionCounts } from "@/lib/batteries/selection-schemas";

afterEach(() => cleanup());

const CONFIGURATION = {
  cellsInSeries: 54,
  stringsInParallel: 2,
  totalUnits: 108,
  totalWeightKg: 3360,
  providedCapacityAh: 600,
  capacityMarginPercent: 88.1,
};

function battery(id: number, modelName: string) {
  return {
    id,
    manufacturer: "EverExceed",
    model_name: modelName,
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 300,
  };
}

const SCORE = { composite: 90, capacityFit: 95, dischargeRateAdequacy: 100, weightEfficiency: 80 };

function metadata(counts: SelectionCounts): RecommendBatteriesOutput["metadata"] {
  return { ...counts, processingTimeMs: 12, voltageConfigurationsConsidered: [2] };
}

const NEW_COUNTS: SelectionCounts = {
  candidatesEvaluated: 76,
  candidatesFiltered: 35,
  candidatesInRange: 35,
  candidatesChecked: 30,
  candidatesQualified: 2,
  candidatesExcluded: 28,
};

function output(counts: SelectionCounts, withRecommendation: boolean): RecommendBatteriesOutput {
  return {
    recommendation: withRecommendation
      ? { battery: battery(1, "RA956-PASS"), score: SCORE, configuration: CONFIGURATION, reasoning: ["ok"] }
      : null,
    alternatives: [],
    metadata: metadata(counts),
  };
}

describe("RecommendBatteriesCard counts line (EBATT-956)", () => {
  it("renders the new counts line on the empty card", () => {
    const { container } = render(<RecommendBatteriesCard data={output(NEW_COUNTS, false)} />);
    expect(container.textContent).toContain("2 qualified, 28 excluded, 30 checked (35 in range)");
    expect(container.textContent).not.toContain("undefined");
  });

  it("renders the new counts line plus the timing on the non-empty card", () => {
    const { container } = render(<RecommendBatteriesCard data={output(NEW_COUNTS, true)} />);
    expect(container.textContent).toContain("2 qualified, 28 excluded, 30 checked (35 in range)");
    expect(container.textContent).toContain("12ms");
    expect(container.textContent).not.toContain("batteries matched");
  });

  it("renders the legacy line for old-payload metadata without printing undefined", () => {
    const legacy: SelectionCounts = { candidatesEvaluated: 76, candidatesFiltered: 76 };
    const { container } = render(<RecommendBatteriesCard data={output(legacy, false)} />);
    expect(container.textContent).toContain("76 candidates evaluated, 76 passed filters");
    expect(container.textContent).not.toContain("undefined");
  });
});

describe("ToolActionFooter test ids and no false Size action (EBATT-956)", () => {
  it("renders the two generic actions and no Size action when nothing qualifies", () => {
    render(
      <ToolActionFooter
        toolName="recommendBatteries"
        args={{}}
        output={{ recommendation: null, alternatives: [] }}
      />,
    );
    expect(screen.getByTestId("tool-action-layout-generic")).toBeInTheDocument();
    expect(screen.getByTestId("tool-action-quote-generic")).toBeInTheDocument();
    expect(screen.queryByTestId("tool-action-size-generic")).toBeNull();
    expect(screen.queryByText("Size recommended battery")).toBeNull();
    expect(screen.queryByText(/recommended battery/i)).toBeNull();
  });

  it("still renders the per-model Size action when a battery is recommended", () => {
    render(
      <ToolActionFooter
        toolName="recommendBatteries"
        args={{}}
        output={{ recommendation: { battery: { model_name: "RA956-PASS" } }, alternatives: [] }}
      />,
    );
    expect(screen.getByTestId("tool-action-size-RA956-PASS")).toBeInTheDocument();
    expect(screen.getByTestId("tool-action-layout-RA956-PASS")).toBeInTheDocument();
    expect(screen.getByTestId("tool-action-quote-RA956-PASS")).toBeInTheDocument();
  });
});
