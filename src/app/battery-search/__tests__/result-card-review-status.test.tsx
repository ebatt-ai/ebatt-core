// @vitest-environment jsdom
/**
 * EBATT-715 Sprint 6, spec §4.6 / test 5 — the search result card shows the battery's stored
 * review status under the manufacturer line, and shows no line when the row carries none
 * (user-library candidates). The text is the stored value only (Claim ↔ Effect Parity).
 *
 * The row builder is shortlist-attach.test.tsx:78-105's RankedBattery shape, so the card renders
 * exactly the props the client passes it.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { ResultCard, type RankedBattery } from "@/app/battery-search/ResultCard";
import type { ReviewStatus } from "@/lib/catalogue-review/types";

function item(status?: ReviewStatus): RankedBattery {
  return {
    battery: {
      id: 42,
      model_name: "TEST-100",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      manufacturer: "TestCo",
      cell_count: 6,
      weight_kg: 30,
      dimensions: { length_mm: 300, width_mm: 170, height_mm: 220 },
      ...(status === undefined ? {} : { review_status: status }),
    },
    score: {
      composite: 82,
      capacityFit: 90,
      dischargeRateAdequacy: 80,
      weightEfficiency: 70,
    },
    configuration: {
      cellsInSeries: 10,
      stringsInParallel: 1,
      totalUnits: 10,
      totalWeightKg: 320,
      providedCapacityAh: 100,
      capacityMarginPercent: 10,
    },
    reasoning: ["Good capacity fit"],
  };
}

function renderCard(status?: ReviewStatus): void {
  render(
    <ResultCard
      item={item(status)}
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

describe("ResultCard review status", () => {
  for (const status of ["unreviewed", "verified", "flagged"] as const) {
    it(`renders the stored value '${status}' exactly once`, () => {
      renderCard(status);
      const line = screen.getByTestId("battery-review-status");
      expect(line).toHaveTextContent(`Battery data review status: ${status}`);
      expect(line.textContent).toBe(`Battery data review status: ${status}`);
      expect(screen.getAllByTestId("battery-review-status")).toHaveLength(1);
    });
  }

  it("renders no status line when the row carries no review_status", () => {
    renderCard();
    expect(screen.queryByTestId("battery-review-status")).toBeNull();
  });

  it("still renders the model name and the score", () => {
    renderCard("verified");
    expect(screen.getByText("TEST-100")).toBeInTheDocument();
    expect(screen.getByText("82")).toBeInTheDocument();
  });
});
