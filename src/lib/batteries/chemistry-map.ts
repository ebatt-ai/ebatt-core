/**
 * Bidirectional mapping between IEEE 485 calculator battery types
 * and battery table chemistry values (EBATT-022 Sprint 4).
 *
 * Calculator uses: "vrla" | "vla" | "lithium" | "nicad"
 * Battery table uses: "VRLA" | "VLA" | "LiFePO4" | "NiCd"
 *
 * Anti-pattern ref: MEMORY.md — Enum Mismatches Across Frontend/Backend Boundaries
 */
import type { BatteryChemistry } from "./schemas";

/** Calculator batteryType values (from BATTERY_TYPES_IEEE485) */
export type CalculatorBatteryType = "vrla" | "vla" | "lithium" | "nicad";

/** Battery table chemistry → Calculator batteryType */
const CHEMISTRY_TO_CALCULATOR: Record<BatteryChemistry, CalculatorBatteryType> =
  {
    VRLA: "vrla",
    VLA: "vla",
    LiFePO4: "lithium",
    NiCd: "nicad",
  } as const;

/** Calculator batteryType → Battery table chemistry */
const CALCULATOR_TO_CHEMISTRY: Record<CalculatorBatteryType, BatteryChemistry> =
  {
    vrla: "VRLA",
    vla: "VLA",
    lithium: "LiFePO4",
    nicad: "NiCd",
  } as const;

/** Convert battery table chemistry to calculator batteryType. Returns null if unknown. */
export function toCalculatorType(
  chemistry: string,
): CalculatorBatteryType | null {
  return (
    CHEMISTRY_TO_CALCULATOR[chemistry as BatteryChemistry] ?? null
  );
}

/** Convert calculator batteryType to battery table chemistry. Returns null if unknown. */
export function toBatteryChemistry(
  calculatorType: string,
): BatteryChemistry | null {
  return (
    CALCULATOR_TO_CHEMISTRY[calculatorType as CalculatorBatteryType] ?? null
  );
}

/** All valid calculator battery type values */
export const CALCULATOR_BATTERY_TYPES: readonly CalculatorBatteryType[] = [
  "vrla",
  "vla",
  "lithium",
  "nicad",
] as const;
