// @vitest-environment jsdom
/**
 * EBATT-804 Sprint 3 review F1 — a 20 °C-rated VLA row is compared on the IEEE 485 25 °C
 * basis, so `providedCapacityAh` is sized from the converted capacity while the served row
 * keeps `nominal_capacity_ah`. The card must print the compared unit (not the printed
 * rating) and disclose the basis on EVERY card, not only the top one (the reasoning list
 * that carries the engine's amendment-6 line is top-card-only).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { ResultCard, type RankedBattery } from "@/app/battery-search/ResultCard";

/** A VLA row printed at 168 Ah / 20 °C; the engine compares 168 × 1.056 = 177.408 Ah. */
function vlaItem(): RankedBattery {
  return {
    battery: {
      id: 7,
      model_name: "3 OPzS 150",
      chemistry: "VLA",
      nominal_voltage: 2,
      nominal_capacity_ah: 168,
      manufacturer: "EverExceed",
      cell_count: 1,
      weight_kg: 12,
      dimensions: { length_mm: 272, width_mm: 205, height_mm: 347 },
      rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 20 },
    },
    score: {
      composite: 78,
      capacityFit: 100,
      dischargeRateAdequacy: 80,
      weightEfficiency: 60,
    },
    configuration: {
      cellsInSeries: 24,
      stringsInParallel: 1,
      totalUnits: 24,
      totalWeightKg: 288,
      providedCapacityAh: 168 * 1.056,
      capacityMarginPercent: 4.36,
    },
    reasoning: ["Provides 4% capacity margin with a single string of 24 cells."],
  };
}

function renderCard(isTop: boolean): void {
  render(
    <ResultCard
      item={vlaItem()}
      isTop={isTop}
      isShortlisted={false}
      onToggleShortlist={() => {}}
      onUseInProject={() => {}}
      ctaState="enabled"
      minimumAh={170}
      selection={null}
    />,
  );
}

afterEach(cleanup);

describe("ResultCard bank capacity on the IEEE 485 25 °C basis (EBATT-804)", () => {
  it.each([false, true])(
    "should print a consistent equation and the basis on a card with isTop=%s",
    (isTop) => {
      renderCard(isTop);
      const bank = screen.getByTestId("bank-capacity");
      expect(bank).toHaveTextContent(
        "1P × 177.4 Ah = 177.4 Ah (rated 168 Ah at 20 °C; compared on the IEEE 485 25 °C basis)" +
          " · meets the 170 Ah minimum",
      );
      // The false arithmetic the review found: nominal (168) beside the converted total.
      expect(bank).not.toHaveTextContent("1P × 168 Ah");
    },
  );

  it("should still state the row's printed per-unit rating", () => {
    renderCard(false);
    expect(screen.getByText(/168 Ah per unit/)).toBeInTheDocument();
  });
});
