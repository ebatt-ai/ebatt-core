// @vitest-environment jsdom
/**
 * EBATT-323 Sprint 2 (§5 test cases) — VentilationDesignSummary render contract.
 *
 *  1. Renders the hybrid split (natural/forced flow), fan totals (working +
 *     redundancy = total, per-fan flow, duct diameter), aperture area +
 *     equivalent diameter, and the H₂ production / corrected-flow headline.
 *  2. Renders exactly one Pill per compliance[] entry with the correct
 *     pass/fail status dot.
 *  3. Renders each warnings[] and recommendations[] string; empty arrays render
 *     no list block at all.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";
import { VentilationDesignSummary } from "@/components/tools/VentilationDesignSummary";

afterEach(cleanup);

function makeResult(
  overrides: Partial<VentilationDesignResult> = {},
): VentilationDesignResult {
  return {
    hybridSplit: {
      naturalPercentage: 0.6,
      forcedPercentage: 0.4,
      naturalFlow: 12.5,
      forcedFlow: 8.3,
      minimumAperture: 240,
      residualShortfall: 0,
      isCompliant: true,
    },
    environmentalCorrections: {
      referenceTemperatureK: 293.15,
      actualTemperatureCelsius: 25,
      temperatureFactor: 1.02,
      referencePressurePa: 101325,
      altitudeMeters: 0,
      pressureAtAltitude: 101325,
      pressureFactor: 1,
      combinedFactor: 1.02,
    },
    correctedVentilationFlow: 20.8,
    fanSystem: {
      baseFans: 2,
      redundancy: 1,
      totalFans: 3,
      perFanFlow: 4.2,
      ductArea: 0.02,
      ductDiameter: 160,
      designVelocity: 3,
      configuration: "2+1",
    },
    apertureArea: 250,
    equivalentDiameter: 178,
    compliance: [
      {
        standard: "EN 50272-2",
        passed: true,
        description: "Meets minimum ventilation flow",
      },
      {
        standard: "IEC 62485-2",
        passed: false,
        description: "Aperture below target",
      },
    ],
    recommendations: ["Install low-level inlet louvres"],
    warnings: ["Elevated altitude correction applied"],
    ...overrides,
  };
}

const BRIDGE: BridgeData = {
  hydrogenProductionRate: 0.125,
  ventilationFlow: 18.75,
  numCells: 24,
  capacityAh: 200,
  batteryType: "VRLA",
  chargingMethod: "Float",
  roomVolume: 72,
  gasEvolutionCurrent: 5,
  dilutionFactor: 2,
};

describe("VentilationDesignSummary (EBATT-323 Sprint 2)", () => {
  it("renders hybrid split, fan totals, aperture geometry, and headline figures", () => {
    const { container } = render(
      <VentilationDesignSummary result={makeResult()} bridgeData={BRIDGE} />,
    );
    const text = container.textContent ?? "";
    // Headline
    expect(text).toContain("0.125"); // H₂ production (m³/h)
    expect(text).toContain("H₂ production (Qh2)");
    expect(text).toContain("f_s = 5"); // OD-3 note
    expect(text.toLowerCase()).not.toContain("rue hydrogen generation");
    expect(text).toContain("20.8"); // corrected ventilation flow
    // Hybrid split
    expect(text).toContain("12.5"); // natural flow
    expect(text).toContain("8.3"); // forced flow
    expect(text).toContain("240"); // minimum aperture (cm²)
    // Fan system
    expect(text).toContain("2 + 1 = 3"); // working + redundancy = total
    expect(text).toContain("4.2"); // per-fan flow
    expect(text).toContain("160"); // duct diameter (mm)
    // Natural aperture geometry
    expect(text).toContain("250"); // aperture area (cm²)
    expect(text).toContain("178"); // equivalent diameter (mm)
  });

  it("renders exactly one Pill per compliance entry with the correct status", () => {
    render(
      <VentilationDesignSummary result={makeResult()} bridgeData={BRIDGE} />,
    );
    const region = screen.getByTestId("vent-compliance");
    // One Pill (status dot) per entry — the header compliance Pill is outside
    // this region, so the count is exactly compliance.length.
    expect(region.querySelectorAll(".rounded-full")).toHaveLength(2);
    expect(region.querySelectorAll(".bg-ok")).toHaveLength(1); // the passed one
    expect(region.querySelectorAll(".bg-fault")).toHaveLength(1); // the failed one
    expect(within(region).getByText("EN 50272-2")).toBeInTheDocument();
    expect(within(region).getByText("IEC 62485-2")).toBeInTheDocument();
  });

  it("renders warnings and recommendations, omitting the block when the array is empty", () => {
    const { rerender } = render(
      <VentilationDesignSummary result={makeResult()} bridgeData={BRIDGE} />,
    );
    expect(screen.getByTestId("vent-warnings")).toBeInTheDocument();
    expect(
      screen.getByText("Elevated altitude correction applied"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("vent-recommendations")).toBeInTheDocument();
    expect(
      screen.getByText("Install low-level inlet louvres"),
    ).toBeInTheDocument();

    rerender(
      <VentilationDesignSummary
        result={makeResult({ warnings: [], recommendations: [] })}
        bridgeData={BRIDGE}
      />,
    );
    expect(screen.queryByTestId("vent-warnings")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vent-recommendations")).not.toBeInTheDocument();
  });
});
