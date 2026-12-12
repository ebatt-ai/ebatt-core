/**
 * IEEE 485 → Ventilation Design Bridge.
 *
 * Converts IEEE 485 battery sizing result + room parameters into
 * VentilationDesignInput by deriving H2 production from the
 * EN 50272-2 H2 venting engine.
 *
 * Server-only (imports from server-only H2 engine).
 */
import "server-only";

import { z } from "zod";
import {
  calculateHydrogenProduction,
  calculateComplianceVentilationFlow,
} from "../calculations/server/engine-h2-venting";
import {
  GAS_EVOLUTION_CURRENTS,
  SAFETY_FACTORS,
} from "../calculations/server/tables/gas-evolution";
import type { VentilationDesignInput } from "./types";

/**
 * Map IEEE 485 calculator battery types (lowercase) to
 * GAS_EVOLUTION_CURRENTS keys (uppercase).
 *
 * Returns null for lithium — LiFePO4 produces negligible H2.
 */
const CALCULATOR_TO_H2_TYPE: Record<string, string | null> = {
  vrla: "VRLA",
  vla: "VLA",
  nicad: "NiCad",
  lithium: null,
};

/** Map a calculator battery type to H2 engine battery type. */
export function mapBatteryTypeForH2(
  calculatorType: string,
): string | null {
  return CALCULATOR_TO_H2_TYPE[calculatorType] ?? null;
}

/** Zod schema for room parameters required by the bridge. */
export const ieee485VentilationBridgeSchema = z.object({
  roomHeight: z
    .number()
    .min(1, "Room height must be at least 1 m")
    .max(20, "Room height must not exceed 20 m"),
  roomLength: z
    .number()
    .min(1, "Room length must be at least 1 m")
    .max(100, "Room length must not exceed 100 m"),
  roomWidth: z
    .number()
    .min(1, "Room width must be at least 1 m")
    .max(100, "Room width must not exceed 100 m"),
  heightDifference: z
    .number()
    .min(0.1, "Height difference must be at least 0.1 m")
    .max(10, "Height difference must not exceed 10 m")
    .optional(),
  temperatureCelsius: z
    .number()
    .min(-40, "Temperature must be at least -40 C")
    .max(60, "Temperature must not exceed 60 C")
    .default(25),
  altitudeMeters: z
    .number()
    .min(-200, "Altitude must be at least -200 m")
    .max(3000, "Altitude must not exceed 3000 m")
    .default(0),
  chargingMethod: z.enum(["Float", "Boost"]).default("Float"),
});

export type IEEE485VentilationBridgeInput = z.infer<
  typeof ieee485VentilationBridgeSchema
>;

/** Subset of IEEE485Result that the bridge needs. */
export interface IEEE485ResultSubset {
  cellsInSeries: number;
  requiredCellCapacity: number;
}

/** Data carried forward from the bridge for downstream consumers (API, PDF, AI). */
export interface BridgeData {
  hydrogenProductionRate: number;
  ventilationFlow: number;
  numCells: number;
  capacityAh: number;
  batteryType: string;
  chargingMethod: string;
  roomVolume: number;
  /** Gas evolution current (mA/Ah) = GAS_EVOLUTION_CURRENTS[h2Type][chargingMethod]. */
  gasEvolutionCurrent: number;
  /**
   * EN 50272-2 target H2 concentration (%). Informational/supplementary only —
   * it no longer drives the compliance ventilation flow Q (which already embeds
   * dilution and safety via the 0.05 coefficient).
   */
  dilutionFactor: number;
}

/** Result from the bridge function. */
export interface IEEE485VentilationBridgeResult {
  ventilationInput: VentilationDesignInput;
  bridgeData: BridgeData;
}

/**
 * Extract ventilation design input from an IEEE 485 result.
 *
 * Derives H2 production rate and ventilation flow from the H2 venting engine,
 * then constructs a VentilationDesignInput for the ventilation design engine.
 *
 * Returns null if the battery type produces no significant H2 (e.g. lithium).
 */
export function extractVentilationFromIEEE485(
  ieee485Result: IEEE485ResultSubset,
  roomParams: IEEE485VentilationBridgeInput,
  batteryType: string,
): IEEE485VentilationBridgeResult | null {
  const h2BatteryType = mapBatteryTypeForH2(batteryType);
  if (h2BatteryType === null) {
    return null;
  }

  const { cellsInSeries, requiredCellCapacity } = ieee485Result;
  const { chargingMethod } = roomParams;

  // True hydrogen generation Qh2 (display-only) for the "hydrogen production" field.
  const hydrogenProductionRate = calculateHydrogenProduction(
    h2BatteryType,
    chargingMethod,
    cellsInSeries,
    requiredCellCapacity,
  );

  // Required ventilation air flow Q per EN 50272-2 — the compliance flow itself,
  // not a second dilution of Qh2 against the target concentration.
  const ventilationFlow = calculateComplianceVentilationFlow(
    h2BatteryType,
    chargingMethod,
    cellsInSeries,
    requiredCellCapacity,
  );

  const roomVolume =
    roomParams.roomLength * roomParams.roomWidth * roomParams.roomHeight;

  const ventilationInput: VentilationDesignInput = {
    hydrogenProductionRate,
    ventilationFlow,
    roomHeight: roomParams.roomHeight,
    heightDifference: roomParams.heightDifference,
    temperatureCelsius: roomParams.temperatureCelsius,
    altitudeMeters: roomParams.altitudeMeters,
  };

  const bridgeData: BridgeData = {
    hydrogenProductionRate,
    ventilationFlow,
    numCells: cellsInSeries,
    capacityAh: requiredCellCapacity,
    batteryType: h2BatteryType,
    chargingMethod,
    roomVolume,
    gasEvolutionCurrent:
      GAS_EVOLUTION_CURRENTS[h2BatteryType]?.[chargingMethod] ?? 0,
    dilutionFactor: SAFETY_FACTORS.TARGET_HYDROGEN_CONCENTRATION,
  };

  return { ventilationInput, bridgeData };
}
