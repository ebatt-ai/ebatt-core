/**
 * Adapter: a derived IEEE 485 → H2 ventilation design → HydrogenReport PDF props.
 *
 * `buildH2VentPdfPropsFromBridge` maps a `VentilationDesignResult` (from the
 * bridge branch of `POST /api/v1/ventilation/design`) plus its `BridgeData` and
 * the room parameters used to derive it into the `HydrogenVentingPDFReportProps`
 * shape the existing `HydrogenReport` PDF component renders. Every display string
 * mirrors the H2 venting calculator's own derivations
 * (`useH2VentingCalculatorState.ts:316-333`) — same `toFixed` precisions, same
 * formulas — so the reused report reads consistently and no display value is
 * fabricated (quality-gates.md "Claim ↔ Effect Parity").
 *
 * Server-coupled types are imported type-only: `BridgeData` originates in the
 * `server-only` `ieee485-bridge` module, and `import type` erases it at compile
 * time so this module stays client-bundle-safe (EBATT-323 Sprint 3).
 */
import type { HydrogenVentingPDFReportProps } from "@/generated/types";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";
import type { IEEE485VentRoomParams } from "@/lib/ventilation/bridge-client";

/** Air changes per hour = flow ÷ room volume; guarded against a zero volume. */
function airChanges(flow: number, roomVolume: number): string {
  return roomVolume > 0 ? (flow / roomVolume).toFixed(4) : "0.0000";
}

/**
 * Build the `results` sub-object, mirroring the H2 calculator's display strings.
 * Note the deliberate NAME MISMATCH: the PDF's `requiredDiameter` is sourced from
 * `VentilationDesignResult.equivalentDiameter` (there is no `requiredDiameter` on
 * the result). `adjustedOneFanFlow`/`perFanFlow` both display the engine's derived
 * per-working-fan flow; `isCompliant` aggregates every compliance check.
 */
function buildResults(
  result: VentilationDesignResult,
  bridgeData: BridgeData,
): HydrogenVentingPDFReportProps["results"] {
  const { hybridSplit, fanSystem } = result;
  const { roomVolume } = bridgeData;
  const safetyMargin =
    hybridSplit.minimumAperture > 0
      ? ((result.apertureArea / hybridSplit.minimumAperture - 1) * 100).toFixed(1)
      : "0.0";

  return {
    hydrogenProduction: bridgeData.hydrogenProductionRate.toFixed(6),
    naturalVentFlow: hybridSplit.naturalFlow.toFixed(3),
    forcedVentFlow: hybridSplit.forcedFlow.toFixed(3),
    naturalAirChanges: airChanges(hybridSplit.naturalFlow, roomVolume),
    forcedAirChanges: airChanges(hybridSplit.forcedFlow, roomVolume),
    apertureArea: result.apertureArea.toFixed(1),
    requiredDiameter: result.equivalentDiameter.toFixed(1),
    adjustedOneFanFlow: fanSystem.perFanFlow.toFixed(3),
    perFanFlow: fanSystem.perFanFlow.toFixed(3),
    totalFansWithRedundancy: String(fanSystem.totalFans),
    isCompliant: result.compliance.every((c) => c.passed),
    safetyMargin,
    recommendations: result.recommendations,
  };
}

/**
 * Adapt a derived ventilation design to the existing HydrogenReport PDF props.
 *
 * @param result     the `VentilationDesignResult` returned by the bridge route
 * @param bridgeData the bridge-carried battery/room context (numCells, roomVolume…)
 * @param roomParams the room parameters the design was derived with (the source of
 *                   the room dimensions — `BridgeData` carries only `roomVolume`)
 * @param meta       optional report metadata (project name, location)
 */
export function buildH2VentPdfPropsFromBridge(
  result: VentilationDesignResult,
  bridgeData: BridgeData,
  roomParams: IEEE485VentRoomParams,
  meta: { projectName?: string; location?: string },
): HydrogenVentingPDFReportProps {
  const { fanSystem } = result;

  return {
    projectName: meta.projectName,
    location: meta.location,
    batteryParams: {
      batteryType: bridgeData.batteryType,
      chargingMethod: bridgeData.chargingMethod,
      numCells: bridgeData.numCells,
      capacity: bridgeData.capacityAh,
      dilutionFactor: bridgeData.dilutionFactor,
      gasEvolutionCurrent: bridgeData.gasEvolutionCurrent,
    },
    roomParams: {
      length: roomParams.roomLength,
      width: roomParams.roomWidth,
      height: roomParams.roomHeight,
      roomVolume: bridgeData.roomVolume,
      ventilationType: "Hybrid",
      heightDifference: roomParams.heightDifference ?? 0,
      ambientTemp: roomParams.temperatureCelsius,
      altitude: roomParams.altitudeMeters,
    },
    fanConfig: {
      fanFlowRate: fanSystem.perFanFlow,
      fanFlowMargin: 0,
      fansInParallel: fanSystem.baseFans,
      fanRedundancy: fanSystem.redundancy,
    },
    results: buildResults(result, bridgeData),
  };
}
