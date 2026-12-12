// @vitest-environment jsdom
/**
 * EBATT-976 Sprint 2 (A3) — on /battery-search the top result replaces the
 * discharge bar with the warning row, and a non-top flagged result carries the
 * one-line caveat. Clean cards render exactly as before.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { ResultCard, type RankedBattery } from "@/app/battery-search/ResultCard";

afterEach(() => cleanup());

const ROW = "Not confirmed: catalogue data under review";
const LINE = "Discharge rate not confirmed: catalogue data under review";
const FLAG = { code: "catalogue_rate_exceeds_rated_capacity", detail: "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min." };

function item(withFlag: boolean): RankedBattery {
  return {
    battery: {
      id: 42,
      model_name: "RA976-FLAGGED",
      chemistry: "VRLA",
      nominal_voltage: 2,
      nominal_capacity_ah: 350,
      manufacturer: "EverExceed",
      cell_count: 1,
      weight_kg: 29.1667,
      dimensions: { length_mm: 233, width_mm: 210, height_mm: 686 },
    },
    score: { composite: 98.77, capacityFit: 97.18, dischargeRateAdequacy: 100, weightEfficiency: 100 },
    configuration: {
      cellsInSeries: 54,
      stringsInParallel: 1,
      totalUnits: 54,
      totalWeightKg: 1575,
      providedCapacityAh: 350,
      capacityMarginPercent: 9.717868,
    },
    reasoning: ["Discharge adequacy could not be confirmed."],
    ...(withFlag ? { dataQuality: FLAG } : {}),
  };
}

function renderCard(withFlag: boolean, isTop: boolean): HTMLElement {
  const { container } = render(
    <ResultCard
      item={item(withFlag)}
      isTop={isTop}
      isShortlisted={false}
      onToggleShortlist={() => {}}
      onUseInProject={() => {}}
      ctaState="enabled"
      minimumAh={319}
      selection={null}
    />,
  );
  return container;
}

function widthBars(container: HTMLElement): number {
  return container.querySelectorAll('[style*="width"]').length;
}

describe("ResultCard data quality (EBATT-976)", () => {
  it("should replace the discharge bar on a flagged top result", () => {
    const container = renderCard(true, true);
    expect(screen.getByText(ROW)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Discharge rate\s*\d/);
    expect(widthBars(container)).toBe(2);
  });

  it("should show the one-line caveat on a flagged non-top result", () => {
    const container = renderCard(true, false);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(container.textContent).not.toContain(ROW);
    expect(widthBars(container)).toBe(0);
  });

  it("should render a clean top result exactly as before", () => {
    const container = renderCard(false, true);
    expect(container.textContent).toMatch(/Discharge rate\s*100/);
    expect(container.textContent).not.toContain(ROW);
    expect(container.textContent).not.toContain(LINE);
    expect(widthBars(container)).toBe(3);
  });

  it("should render a clean non-top result without the caveat", () => {
    const container = renderCard(false, false);
    expect(container.textContent).not.toContain(ROW);
    expect(container.textContent).not.toContain(LINE);
    expect(widthBars(container)).toBe(0);
  });
});
