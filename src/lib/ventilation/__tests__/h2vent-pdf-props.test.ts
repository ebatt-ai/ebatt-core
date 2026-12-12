/**
 * Tests for buildH2VentPdfPropsFromBridge (EBATT-323 Sprint 3).
 *
 * Covers the full field mapping, the equivalentDiameter → requiredDiameter
 * NAME-MISMATCH regression, isCompliant aggregation, the air-changes and
 * safetyMargin zero-guards, and room-dimension pass-through (BridgeData carries
 * no room dims). Deterministic fixtures only — no time/random dependence.
 */
import { describe, it, expect } from "vitest";

import { buildH2VentPdfPropsFromBridge } from "@/lib/ventilation/h2vent-pdf-props";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";
import type { IEEE485VentRoomParams } from "@/lib/ventilation/bridge-client";

function makeResult(
  overrides: Partial<VentilationDesignResult> = {},
): VentilationDesignResult {
  return {
    hybridSplit: {
      naturalPercentage: 0.6,
      forcedPercentage: 0.4,
      naturalFlow: 12.345,
      forcedFlow: 8.222,
      minimumAperture: 100,
      residualShortfall: 0,
      isCompliant: true,
    },
    environmentalCorrections: {
      referenceTemperatureK: 293.15,
      actualTemperatureCelsius: 25,
      temperatureFactor: 1.0,
      referencePressurePa: 101325,
      altitudeMeters: 100,
      pressureAtAltitude: 100129,
      pressureFactor: 1.01,
      combinedFactor: 1.01,
    },
    correctedVentilationFlow: 20.567,
    fanSystem: {
      baseFans: 2,
      redundancy: 1,
      totalFans: 3,
      perFanFlow: 10.284,
      ductArea: 0.05,
      ductDiameter: 252.3,
      designVelocity: 4,
      configuration: "2 working + 1 standby",
    },
    apertureArea: 150,
    equivalentDiameter: 138.2,
    compliance: [
      { standard: "EN 50272-2", passed: true, description: "H2 dilution ok" },
      { standard: "IEC 62485-2", passed: true, description: "aperture ok" },
    ],
    recommendations: ["Add a low-level inlet vent", "Verify fan interlock"],
    warnings: [],
    ...overrides,
  };
}

const bridgeData: BridgeData = {
  hydrogenProductionRate: 0.001234,
  ventilationFlow: 20.567,
  numCells: 24,
  capacityAh: 200,
  batteryType: "VRLA",
  chargingMethod: "Float",
  roomVolume: 72,
  gasEvolutionCurrent: 1,
  dilutionFactor: 2,
};

const roomParams: IEEE485VentRoomParams = {
  roomLength: 6,
  roomWidth: 4,
  roomHeight: 3,
  heightDifference: 1.5,
  temperatureCelsius: 25,
  altitudeMeters: 100,
  chargingMethod: "Float",
};

describe("buildH2VentPdfPropsFromBridge", () => {
  it("maps every batteryParams field from BridgeData", () => {
    const props = buildH2VentPdfPropsFromBridge(makeResult(), bridgeData, roomParams, {
      projectName: "Substation A",
    });
    expect(props.batteryParams).toEqual({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacity: 200,
      dilutionFactor: 2,
      gasEvolutionCurrent: 1,
    });
    expect(props.projectName).toBe("Substation A");
  });

  it("maps roomParams — dimensions from roomParams, volume from bridgeData", () => {
    const props = buildH2VentPdfPropsFromBridge(makeResult(), bridgeData, roomParams, {});
    // BridgeData carries no length/width/height/ambientTemp/altitude — they must
    // come from the room params the design was derived with.
    expect(props.roomParams).toEqual({
      length: 6,
      width: 4,
      height: 3,
      roomVolume: 72,
      ventilationType: "Hybrid",
      heightDifference: 1.5,
      ambientTemp: 25,
      altitude: 100,
    });
  });

  it("defaults heightDifference to 0 when the room params omit it", () => {
    const { heightDifference: _omit, ...noHd } = roomParams;
    const props = buildH2VentPdfPropsFromBridge(makeResult(), bridgeData, noHd, {});
    expect(props.roomParams.heightDifference).toBe(0);
  });

  it("maps the results with the H2-calculator's toFixed precisions", () => {
    const props = buildH2VentPdfPropsFromBridge(makeResult(), bridgeData, roomParams, {});
    expect(props.results).toEqual({
      hydrogenProduction: "0.001234",
      naturalVentFlow: "12.345",
      forcedVentFlow: "8.222",
      naturalAirChanges: (12.345 / 72).toFixed(4),
      forcedAirChanges: (8.222 / 72).toFixed(4),
      apertureArea: "150.0",
      requiredDiameter: "138.2",
      adjustedOneFanFlow: "10.284",
      perFanFlow: "10.284",
      totalFansWithRedundancy: "3",
      isCompliant: true,
      safetyMargin: "50.0",
      recommendations: ["Add a low-level inlet vent", "Verify fan interlock"],
    });
  });

  it("sources requiredDiameter from equivalentDiameter (NAME MISMATCH regression)", () => {
    const result = makeResult({ equivalentDiameter: 173.9 });
    const props = buildH2VentPdfPropsFromBridge(result, bridgeData, roomParams, {});
    // The PDF field is requiredDiameter; the source field is equivalentDiameter.
    expect(props.results.requiredDiameter).toBe(result.equivalentDiameter.toFixed(1));
    expect(props.results.requiredDiameter).toBe("173.9");
  });

  it("aggregates isCompliant = false when any compliance check fails", () => {
    const result = makeResult({
      compliance: [
        { standard: "EN 50272-2", passed: true, description: "ok" },
        { standard: "IEC 62485-2", passed: false, description: "aperture short" },
      ],
    });
    const props = buildH2VentPdfPropsFromBridge(result, bridgeData, roomParams, {});
    expect(props.results.isCompliant).toBe(false);
  });

  it("guards air-changes against a zero room volume (no NaN/Infinity in the PDF)", () => {
    const props = buildH2VentPdfPropsFromBridge(
      makeResult(),
      { ...bridgeData, roomVolume: 0 },
      roomParams,
      {},
    );
    expect(props.results.naturalAirChanges).toBe("0.0000");
    expect(props.results.forcedAirChanges).toBe("0.0000");
  });

  it("guards safetyMargin against a zero minimum aperture", () => {
    const result = makeResult({
      hybridSplit: { ...makeResult().hybridSplit, minimumAperture: 0 },
    });
    const props = buildH2VentPdfPropsFromBridge(result, bridgeData, roomParams, {});
    expect(props.results.safetyMargin).toBe("0.0");
  });

  it("populates fanConfig from the derived fan system", () => {
    const props = buildH2VentPdfPropsFromBridge(makeResult(), bridgeData, roomParams, {});
    expect(props.fanConfig).toEqual({
      fanFlowRate: 10.284,
      fanFlowMargin: 0,
      fansInParallel: 2,
      fanRedundancy: 1,
    });
  });
});
