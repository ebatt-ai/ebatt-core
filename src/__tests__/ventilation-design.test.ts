/**
 * Tests for EN 50272-2 ventilation design engine (EBATT-021 Phase 1).
 * Covers: environmental corrections, hybrid split, fan sizing, aperture,
 * compliance, warnings, and full system design integration.
 */
import { describe, it, expect } from "vitest";
import {
  designVentilationSystem,
  calculateEnvironmentalCorrections,
  calculateHybridSplit,
  designFanSystem,
  calculateEquivalentDiameter,
} from "@/lib/ventilation/ventilation-design";
import { APERTURE, ENVIRONMENT, FAN_SIZING, HYBRID_SPLIT } from "@/lib/ventilation/constants";
import type { VentilationDesignInput } from "@/lib/ventilation/types";

// --- Environmental Corrections ---

describe("calculateEnvironmentalCorrections", () => {
  it("should return factor ~1.0 at sea level and 20C reference", () => {
    const result = calculateEnvironmentalCorrections(20, 0);
    expect(result.temperatureFactor).toBeCloseTo(1.0, 2);
    expect(result.pressureFactor).toBeCloseTo(1.0, 2);
    expect(result.combinedFactor).toBeCloseTo(1.0, 2);
  });

  it("should increase temperature factor above 20C", () => {
    const result = calculateEnvironmentalCorrections(40, 0);
    // (40 + 273.15) / 293 = 313.15 / 293 ≈ 1.0688
    expect(result.temperatureFactor).toBeGreaterThan(1.0);
    expect(result.temperatureFactor).toBeCloseTo(1.0688, 3);
  });

  it("should decrease temperature factor below 20C", () => {
    const result = calculateEnvironmentalCorrections(-10, 0);
    // (-10 + 273.15) / 293 = 263.15 / 293 ≈ 0.8982
    expect(result.temperatureFactor).toBeLessThan(1.0);
    expect(result.temperatureFactor).toBeCloseTo(0.8982, 3);
  });

  it("should increase pressure factor at high altitude", () => {
    const result = calculateEnvironmentalCorrections(20, 2000);
    // At 2000m, pressure drops, so P0/P > 1
    expect(result.pressureFactor).toBeGreaterThan(1.0);
    expect(result.pressureAtAltitude).toBeLessThan(ENVIRONMENT.REFERENCE_PRESSURE_PA);
  });

  it("should decrease pressure factor below sea level", () => {
    const result = calculateEnvironmentalCorrections(20, -200);
    // Below sea level, pressure increases, so P0/P < 1
    expect(result.pressureFactor).toBeLessThan(1.0);
    expect(result.pressureAtAltitude).toBeGreaterThan(ENVIRONMENT.REFERENCE_PRESSURE_PA);
  });

  it("should produce combined factor > 1 for hot + high altitude", () => {
    const result = calculateEnvironmentalCorrections(45, 2500);
    // Both factors > 1 → combined >> 1
    expect(result.combinedFactor).toBeGreaterThan(1.3);
  });

  it("should produce combined factor < 1 for cold + below sea level", () => {
    const result = calculateEnvironmentalCorrections(-30, -200);
    // Both factors < 1 → combined < 1
    expect(result.combinedFactor).toBeLessThan(1.0);
  });

  it("should keep combined factor within reasonable range (0.5-2.0)", () => {
    // Extreme case: -40C, 3000m
    const extreme = calculateEnvironmentalCorrections(-40, 3000);
    expect(extreme.combinedFactor).toBeGreaterThan(0.5);
    expect(extreme.combinedFactor).toBeLessThan(2.0);

    // Extreme case: 60C, -200m
    const extremeHot = calculateEnvironmentalCorrections(60, -200);
    expect(extremeHot.combinedFactor).toBeGreaterThan(0.5);
    expect(extremeHot.combinedFactor).toBeLessThan(2.0);
  });

  it("should return reference values in the result", () => {
    const result = calculateEnvironmentalCorrections(25, 500);
    expect(result.referenceTemperatureK).toBe(ENVIRONMENT.REFERENCE_TEMP_K);
    expect(result.referencePressurePa).toBe(ENVIRONMENT.REFERENCE_PRESSURE_PA);
    expect(result.actualTemperatureCelsius).toBe(25);
    expect(result.altitudeMeters).toBe(500);
  });
});

// --- Hybrid Ventilation Split ---

describe("calculateHybridSplit", () => {
  it("should split flow 30% natural / 70% forced", () => {
    const result = calculateHybridSplit(100, 3);
    expect(result.naturalFlow).toBeCloseTo(30, 1);
    expect(result.forcedFlow).toBeCloseTo(70, 1);
    expect(result.naturalPercentage).toBe(HYBRID_SPLIT.NATURAL_FRACTION);
    expect(result.forcedPercentage).toBe(HYBRID_SPLIT.FORCED_FRACTION);
  });

  it("should enforce minimum aperture of 100 cm2", () => {
    // Very small flow — raw aperture would be < 100 cm2
    const result = calculateHybridSplit(0.1, 3);
    expect(result.minimumAperture).toBeGreaterThanOrEqual(APERTURE.MINIMUM_AREA_CM2);
  });

  it("should calculate aperture above minimum for large flows", () => {
    // Large flow should produce aperture > 100 cm2
    const result = calculateHybridSplit(1000, 3);
    expect(result.minimumAperture).toBeGreaterThan(APERTURE.MINIMUM_AREA_CM2);
  });

  it("should use heightDifference when provided", () => {
    // Use large flow so raw aperture exceeds 100 cm2 minimum (no clamping)
    const withHeight = calculateHybridSplit(1000, 3, 2);
    const withRoomHeight = calculateHybridSplit(1000, 3);
    // Different effective height (2m vs 3m) → different sqrt(h) → different aperture
    expect(withHeight.minimumAperture).not.toBe(withRoomHeight.minimumAperture);
    // Smaller height → larger aperture (inversely proportional to sqrt(h))
    expect(withHeight.minimumAperture).toBeGreaterThan(withRoomHeight.minimumAperture);
  });

  it("should fall back to roomHeight when heightDifference is undefined", () => {
    const result = calculateHybridSplit(100, 3, undefined);
    // sqrtHeight = sqrt(3) ≈ 1.732
    // rawAperture = (30 * 100) / (28.8 * 1.732) ≈ 60.13
    // minimumAperture = max(100, 60.13) = 100
    expect(result.minimumAperture).toBe(APERTURE.MINIMUM_AREA_CM2);
  });

  it("should have zero residual shortfall in standard configuration", () => {
    const result = calculateHybridSplit(100, 3);
    expect(result.residualShortfall).toBe(0);
  });

  it("should be compliant when aperture meets minimum", () => {
    const result = calculateHybridSplit(100, 3);
    expect(result.isCompliant).toBe(true);
  });
});

// --- Fan System Design ---

describe("designFanSystem", () => {
  it("should use minimum 2 fans for small flows", () => {
    const result = designFanSystem(100);
    expect(result.baseFans).toBe(FAN_SIZING.MIN_FAN_COUNT);
    expect(result.totalFans).toBe(FAN_SIZING.MIN_FAN_COUNT + FAN_SIZING.DEFAULT_REDUNDANCY);
  });

  it("should calculate per-fan flow correctly", () => {
    const result = designFanSystem(600);
    expect(result.baseFans).toBe(2);
    expect(result.perFanFlow).toBeCloseTo(300, 1);
  });

  it("should scale up fans for large flows", () => {
    const result = designFanSystem(1500);
    // ceil(1500 / 500) = 3 fans
    expect(result.baseFans).toBe(3);
    expect(result.totalFans).toBe(4);
    expect(result.perFanFlow).toBeCloseTo(500, 1);
  });

  it("should handle very large flows (5+ fans)", () => {
    const result = designFanSystem(3000);
    // ceil(3000 / 500) = 6 fans
    expect(result.baseFans).toBe(6);
    expect(result.totalFans).toBe(7);
  });

  it("should include N+1 redundancy", () => {
    const result = designFanSystem(400);
    expect(result.redundancy).toBe(FAN_SIZING.DEFAULT_REDUNDANCY);
    expect(result.totalFans).toBe(result.baseFans + result.redundancy);
  });

  it("should calculate duct area from forced flow", () => {
    const result = designFanSystem(3600);
    // 3600 m3/h = 1 m3/s; area = 1/5 = 0.2 m2
    expect(result.ductArea).toBeCloseTo(0.2, 3);
  });

  it("should calculate duct diameter correctly", () => {
    const result = designFanSystem(3600);
    // area = 0.2 m2; D = sqrt(4*0.2/pi) ≈ 0.5046 m ≈ 504.6 mm
    expect(result.ductDiameter).toBeCloseTo(504.6, 0);
  });

  it("should use design velocity of 5 m/s", () => {
    const result = designFanSystem(100);
    expect(result.designVelocity).toBe(FAN_SIZING.DESIGN_VELOCITY_MS);
  });

  it("should describe configuration for small system", () => {
    const result = designFanSystem(400);
    expect(result.configuration).toContain("duty/standby");
  });

  it("should describe configuration for large system", () => {
    const result = designFanSystem(2000);
    expect(result.configuration).toContain("parallel");
  });
});

// --- Equivalent Diameter ---

describe("calculateEquivalentDiameter", () => {
  it("should calculate diameter for 100 cm2 aperture", () => {
    // 100 cm2 = 0.01 m2; D = 2*sqrt(0.01/pi) ≈ 0.1128 m ≈ 112.8 mm
    const result = calculateEquivalentDiameter(100);
    expect(result).toBeCloseTo(112.8, 0);
  });

  it("should scale with area (4x area = 2x diameter)", () => {
    const d100 = calculateEquivalentDiameter(100);
    const d400 = calculateEquivalentDiameter(400);
    expect(d400 / d100).toBeCloseTo(2.0, 1);
  });
});

// --- Full System Design (Integration) ---

describe("designVentilationSystem", () => {
  const standardInput: VentilationDesignInput = {
    hydrogenProductionRate: 0.005,
    ventilationFlow: 2.5,
    roomHeight: 3,
    temperatureCelsius: 20,
    altitudeMeters: 0,
  };

  it("should return all required result fields", () => {
    const result = designVentilationSystem(standardInput);
    expect(result.hybridSplit).toBeDefined();
    expect(result.environmentalCorrections).toBeDefined();
    expect(result.correctedVentilationFlow).toBeGreaterThan(0);
    expect(result.fanSystem).toBeDefined();
    expect(result.apertureArea).toBeGreaterThanOrEqual(APERTURE.MINIMUM_AREA_CM2);
    expect(result.equivalentDiameter).toBeGreaterThan(0);
    expect(result.compliance).toBeDefined();
    expect(result.compliance.length).toBeGreaterThan(0);
    expect(result.recommendations).toBeDefined();
    expect(result.warnings).toBeDefined();
  });

  it("should apply environmental corrections to ventilation flow", () => {
    const hotHighResult = designVentilationSystem({
      ...standardInput,
      temperatureCelsius: 45,
      altitudeMeters: 2000,
    });
    // Corrected flow should be higher than base flow
    expect(hotHighResult.correctedVentilationFlow).toBeGreaterThan(
      standardInput.ventilationFlow,
    );
  });

  it("should not significantly change flow at reference conditions", () => {
    const result = designVentilationSystem(standardInput);
    // At 20C, 0m — correction factor ~1.0
    expect(result.correctedVentilationFlow).toBeCloseTo(
      standardInput.ventilationFlow,
      1,
    );
  });

  it("should produce compliant design for standard inputs", () => {
    const result = designVentilationSystem(standardInput);
    const allPassed = result.compliance.every((c) => c.passed);
    expect(allPassed).toBe(true);
  });

  it("should generate warnings for high altitude", () => {
    const result = designVentilationSystem({
      ...standardInput,
      altitudeMeters: 2500,
    });
    const altWarning = result.warnings.find((w) => w.includes("altitude"));
    expect(altWarning).toBeDefined();
  });

  it("should generate warnings for extreme cold", () => {
    const result = designVentilationSystem({
      ...standardInput,
      temperatureCelsius: -30,
    });
    const coldWarning = result.warnings.find((w) => w.includes("very low"));
    expect(coldWarning).toBeDefined();
  });

  it("should generate warnings for extreme heat", () => {
    const result = designVentilationSystem({
      ...standardInput,
      temperatureCelsius: 50,
    });
    const heatWarning = result.warnings.find((w) => w.includes("very high"));
    expect(heatWarning).toBeDefined();
  });

  it("should have no warnings for standard conditions", () => {
    const result = designVentilationSystem(standardInput);
    expect(result.warnings.length).toBe(0);
  });

  it("should accept optional heightDifference", () => {
    const result = designVentilationSystem({
      ...standardInput,
      heightDifference: 2.5,
    });
    expect(result.hybridSplit).toBeDefined();
    expect(result.apertureArea).toBeGreaterThanOrEqual(APERTURE.MINIMUM_AREA_CM2);
  });

  it("should produce larger aperture for higher ventilation flows", () => {
    const smallFlow = designVentilationSystem({
      ...standardInput,
      ventilationFlow: 10,
    });
    const largeFlow = designVentilationSystem({
      ...standardInput,
      ventilationFlow: 5000,
    });
    expect(largeFlow.apertureArea).toBeGreaterThan(smallFlow.apertureArea);
  });

  it("should scale fan count with flow", () => {
    const smallFlow = designVentilationSystem({
      ...standardInput,
      ventilationFlow: 100,
    });
    const largeFlow = designVentilationSystem({
      ...standardInput,
      ventilationFlow: 5000,
    });
    expect(largeFlow.fanSystem.baseFans).toBeGreaterThan(
      smallFlow.fanSystem.baseFans,
    );
  });

  it("should include EN 50272-2 compliance check", () => {
    const result = designVentilationSystem(standardInput);
    const en50272 = result.compliance.find((c) => c.standard === "EN 50272-2");
    expect(en50272).toBeDefined();
  });

  it("should include IEEE 1635 compliance check", () => {
    const result = designVentilationSystem(standardInput);
    const ieee1635 = result.compliance.find((c) => c.standard === "IEEE 1635");
    expect(ieee1635).toBeDefined();
  });

  it("should include IEEE 484 compliance check", () => {
    const result = designVentilationSystem(standardInput);
    const ieee484 = result.compliance.find((c) => c.standard === "IEEE 484");
    expect(ieee484).toBeDefined();
  });
});
