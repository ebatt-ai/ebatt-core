// @vitest-environment jsdom
/**
 * EBATT-990 Sprint 1 — the search result card discloses a non-10-hour printed
 * rating on BOTH the top card and the non-top cards (the grid renders on both),
 * and shows nothing for a 10-hour or basis-less row.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { ResultCard, type RankedBattery } from "@/app/battery-search/ResultCard";
import type { RatingBasis } from "@/lib/batteries/schemas";

const NOTE =
  "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.";

const BASIS_20H: RatingBasis = {
  capacity_rate_hours: 20,
  end_cell_voltage: 1.75,
  capacity_ref_temp_c: 20,
};
const BASIS_10H: RatingBasis = {
  capacity_rate_hours: 10,
  end_cell_voltage: 1.8,
  capacity_ref_temp_c: 25,
};

function item(ratingBasis: RatingBasis | null | undefined): RankedBattery {
  return {
    battery: {
      id: 9,
      model_name: "12-100G",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      manufacturer: "EverExceed",
      cell_count: 6,
      weight_kg: 30,
      dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
      ...(ratingBasis === undefined ? {} : { rating_basis: ratingBasis }),
    },
    score: { composite: 78, capacityFit: 100, dischargeRateAdequacy: 90, weightEfficiency: 60 },
    configuration: {
      cellsInSeries: 6,
      stringsInParallel: 1,
      totalUnits: 6,
      totalWeightKg: 30,
      providedCapacityAh: 100,
      capacityMarginPercent: 0,
    },
    reasoning: ["Provides 0% capacity margin with a single string of 6 cells."],
  };
}

function renderCard(ratingBasis: RatingBasis | null | undefined, isTop: boolean): void {
  render(
    <ResultCard
      item={item(ratingBasis)}
      isTop={isTop}
      isShortlisted={false}
      onToggleShortlist={() => {}}
      onUseInProject={() => {}}
      ctaState="enabled"
      minimumAh={100}
      selection={null}
    />,
  );
}

afterEach(cleanup);

describe("ResultCard off-reference rating disclosure (EBATT-990)", () => {
  it.each([false, true])("should show the exact note on a 20-hour card with isTop=%s", (isTop) => {
    renderCard(BASIS_20H, isTop);
    expect(screen.getByTestId("off-reference-rating-note")).toHaveTextContent(NOTE);
  });

  it("should show nothing for a 10-hour basis", () => {
    renderCard(BASIS_10H, true);
    expect(screen.queryByTestId("off-reference-rating-note")).toBeNull();
  });

  it("should show nothing for a basis-less row", () => {
    renderCard(undefined, false);
    expect(screen.queryByTestId("off-reference-rating-note")).toBeNull();
  });
});
