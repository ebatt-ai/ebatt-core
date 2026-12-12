// @vitest-environment jsdom
/**
 * EBATT-930 Sprint 1 — IEEE485ResultTiles, the extracted lithium-aware result
 * tiles. Every figure asserted here is read from the shipped `CalculationDetails`
 * or the engine's own `lithiumSizing` block; nothing re-implements the sizing.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  BATTERY_SPECS_DISPLAY,
  INDUSTRY_FACTORS_DISPLAY,
} from "@/lib/calculations/shared/constants-public";
import {
  CHECKED_NOT_SIZED_NOTE,
  REFERENCE_ONLY_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";
import { TEMPERATURE_INPUT_LABEL } from "@/lib/calculations/shared/temperature-basis-copy";
import type { CalculationDetails, LoadStep } from "../../../generated/types";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import type { IEEE485Result } from "@/lib/calculations/shared/types";
import {
  IEEE485ResultTiles,
  fractionPercent,
} from "@/components/tools/IEEE485ResultTiles";

afterEach(cleanup);

function detailsStub(overrides: Partial<CalculationDetails> = {}): CalculationDetails {
  return {
    temperatureFactors: { Kt: 1.04, adjustedPeukertN: 1.22, tempRateFactor: 1 },
    loadAnalysis: {
      totalDuration: 1,
      avgCurrent: 10,
      peakCurrent: 10,
      peakToAverageRatio: 1,
    },
    capacityFactors: {
      tempMarginAdjustment: 1,
      effectiveAgingFactor: 1.25,
      effectiveEfficiency: 0.95,
      totalMargin: 1.15,
    },
    finalCapacity: 100,
    ...overrides,
  };
}

const normalize = (value: string | null): string => (value ?? "").replace(/\s+/g, " ").trim();

const tilesText = (): string => normalize(screen.getByTestId("ieee485-result-tiles").textContent);

function renderTiles(options: {
  batteryType?: string;
  lithiumSizing: IEEE485LithiumSizing | null;
  details?: CalculationDetails;
  temperature?: string;
  designMargin?: string;
}): void {
  render(
    <IEEE485ResultTiles
      details={options.details ?? detailsStub()}
      batteryType={options.batteryType ?? "vrla"}
      industry="dataCenter"
      temperature={options.temperature ?? "25"}
      designMargin={options.designMargin ?? "1.15"}
      systemVoltage="48"
      lithiumSizing={options.lithiumSizing}
    />,
  );
}

describe("fractionPercent", () => {
  it("renders a fraction as a compact percentage", () => {
    expect(fractionPercent(0.8)).toBe("80");
    expect(fractionPercent(0.95)).toBe("95");
    expect(fractionPercent(0.875)).toBe("87.5");
    expect(fractionPercent(1)).toBe("100");
  });
});

describe("IEEE485ResultTiles — lead-acid arm", () => {
  it("renders the shipped VRLA tiles and only the margin digits change", () => {
    renderTiles({ lithiumSizing: null });
    expect(screen.getByTestId("ieee485-result-tiles")).toBeInTheDocument();
    const text = tilesText();
    expect(text).toContain("Temperature correction factor");
    expect(text).toContain("1.0400");
    expect(text).toContain("Peukert Number (n)");
    expect(text).toContain("1.2200");
    expect(text).toContain(REFERENCE_ONLY_NOTE);
    expect(text).toContain("Effective Aging Factor");
    expect(text).toContain("1.25");
    expect(text).toContain("Total Design Margin");
    expect(text).toMatch(/Total Design Margin\s*15%/);
    expect(text).toMatch(/Max Depth of Discharge:\s*70%\s*—/);
    expect(text).toContain(CHECKED_NOT_SIZED_NOTE);
    expect(text).toContain(`${TEMPERATURE_INPUT_LABEL}: 25°C`);
    // Shipped load-analysis readouts.
    expect(text).toContain("Duration:60 min");
    expect(text).toContain("Avg Current:10.0 A");
    expect(text).toContain("Peak Current:10.0 A");
    expect(text).toContain("Peak/Avg Ratio:1.00");
    expect(text).toContain(`Battery Type: ${BATTERY_SPECS_DISPLAY.vrla.name}`);
    expect(text).toContain(`Industry: ${INDUSTRY_FACTORS_DISPLAY.dataCenter.description}`);
    expect(text).toContain("System Voltage: 48V DC");
    expect(text).toContain("Design Margin: 15%");
  });

  it("uses the block, not the chemistry string, as the switch", () => {
    renderTiles({ batteryType: "lithium", lithiumSizing: null });
    const text = tilesText();
    expect(text).toContain("Peukert Number (n)");
    expect(text).toContain("Effective Aging Factor");
    expect(text).not.toContain("End-of-life fraction");
  });
});

describe("IEEE485ResultTiles — lithium arm (the real #3076 result)", () => {
  const load: LoadStep = {
    id: 1,
    type: "dc",
    power: 0.4992,
    current: 0,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "RA-5110 load",
  };

  function sizeLithium(
    query: Parameters<typeof calculateIEEE485BatterySize>[10] = {},
  ): IEEE485Result & { lithiumSizing: IEEE485LithiumSizing } {
    const result = calculateIEEE485BatterySize(
      [load],
      "lithium",
      25,
      1.1,
      48,
      undefined,
      undefined,
      undefined,
      "no-model",
      undefined,
      { cellsInSeries: 15, ...query },
    );
    if (!result?.lithiumSizing) throw new Error("engine returned no lithiumSizing block");
    return result as IEEE485Result & { lithiumSizing: IEEE485LithiumSizing };
  }

  it("sizes the #3076 case to 121 Ah with the 0.8 / 0.95 factors", () => {
    const result = sizeLithium();
    expect(result.requiredCellCapacity).toBe(121);
    expect(result.lithiumSizing?.headlineAh).toBe(121);
    expect(result.lithiumSizing?.factors.endOfLifeFraction).toEqual({
      value: 0.8,
      source: "default",
    });
    expect(result.lithiumSizing?.factors.usableFraction.value).toBe(0.95);
    // Non-vacuity for RA-5110a: this is the ampere-hour case, not current-governed.
    expect(result.lithiumSizing?.governedBy).toBe("ampere-hours");
  });

  it("renders end-of-life, margin, usable capacity and design temperature; no Peukert or electrolyte", () => {
    const result = sizeLithium();
    const details = detailsStub({
      temperatureFactors: {
        Kt: 1,
        adjustedPeukertN: BATTERY_SPECS_DISPLAY.lithium.peukertN,
        tempRateFactor: 1,
      },
      capacityFactors: {
        tempMarginAdjustment: 1,
        effectiveAgingFactor: 1,
        effectiveEfficiency: 0.98,
        totalMargin: result.designMargin,
      },
      loadAnalysis: {
        totalDuration: result.totalDurationHours,
        avgCurrent: result.avgCurrent,
        peakCurrent: result.peakCurrent,
        peakToAverageRatio: result.peakToAverageRatio,
      },
    });
    renderTiles({
      batteryType: "lithium",
      details,
      designMargin: "1.1",
      lithiumSizing: result.lithiumSizing,
    });
    const text = tilesText();
    expect(text).toContain("End-of-life fraction");
    expect(text).toContain("80%");
    expect(text).toContain("Source: default");
    expect(text).toContain("Total Design Margin");
    expect(text).toMatch(/Total Design Margin\s*10%/);
    expect(text).toContain("Usable capacity: 95% (default)");
    expect(text).toContain("Design temperature: 25°C");
    expect(text).not.toMatch(/Peukert/i);
    expect(text).not.toMatch(/electrolyte/i);
  });

  it("renders entered end-of-life and usable fractions with their source", () => {
    const result = sizeLithium({ endOfLifeFraction: 0.7, usableFraction: 0.9 });
    renderTiles({ batteryType: "lithium", lithiumSizing: result.lithiumSizing });
    const text = tilesText();
    expect(text).toContain("70%");
    expect(text).toContain("Source: entered");
    expect(text).toContain("90% (entered)");
  });

  it("renders no Peukert tile with a block and one without it (non-vacuous pair)", () => {
    const result = sizeLithium();
    const { unmount } = render(
      <IEEE485ResultTiles
        details={detailsStub()}
        batteryType="lithium"
        industry="dataCenter"
        temperature="25"
        designMargin="1.1"
        systemVoltage="48"
        lithiumSizing={result.lithiumSizing}
      />,
    );
    expect(tilesText()).not.toContain("Peukert Number (n)");
    unmount();

    renderTiles({ lithiumSizing: null });
    expect(tilesText()).toContain("Peukert Number (n)");
  });
});
