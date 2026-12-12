/**
 * IEEE 485 → DC System Configurator prefill mapping (EBATT-335 Sprint 1, spec §4.2).
 *
 * Pure, side-effect-free: `import type` only for the cross-module types plus a
 * value import of DC_CATALOG_VOLTAGES. No `Date`, no React, no `server-only`,
 * no Node builtins — so it is Worker-safe and directly unit-testable.
 *
 * Maps live IEEE 485 sizing state (loads, system voltage, sized capacity) into
 * the DCSC form override consumed by useDcConfiguratorState's §4.1 prefill arg.
 * The two heuristics here (standing-load derivation, catalog-voltage snap) are
 * design decisions documented by the spec author (§2, §7) and surfaced to the
 * engineer as editable prefilled values in Sprint 2 — not silent transforms.
 */
import type { LoadStep, IEEE485Result } from "@ebatt/types"; // → ./generated/types (tsconfig paths)
import type { DcConfiguratorFormState } from "@/lib/dc-systems/configurator-form";
import { DC_CATALOG_VOLTAGES } from "@/lib/dc-systems/configurator-form";

/** Owner recharge convention: C/10 (default) or C/5. */
export type RechargeFactor = "C/10" | "C/5";

/** What the Add Charger drawer needs, derived from live IEEE 485 state. */
export interface DcChargerPrefill {
  standingLoadWatts: number; // continuous DC load, W
  backupMinutes: number; // duty-cycle span, minutes
  nominalBatteryVoltage: number; // snapped to a catalog voltage
  rawSystemVoltage: number; // the IEEE 485 value before snapping
  voltageSnapped: boolean; // true when rawSystemVoltage not in the catalog set
  requiredCapacityAh: number; // IEEE 485 requiredCellCapacity (reference only)
  rechargeRatePercent: number; // C/10 → 10, C/5 → 20; a sized lithium result → its own rate (EBATT-945 §4.5)
}

/**
 * Sum, in watts, of load steps spanning the full duty-cycle window — the
 * continuous DC load still energised at the end of backup. IEEE 485 LoadStep
 * has no isContinuous flag, so "standing load" is derived as the steps present
 * for the whole cycle (startTime <= 0 && endTime >= max(endTime)). Heuristic,
 * surfaced as an editable prefilled row (spec §2/§7).
 */
export function extractStandingLoadWatts(loads: LoadStep[]): number {
  if (loads.length === 0) return 0;
  const endMax = Math.max(...loads.map((l) => l.endTime));
  return loads
    .filter((l) => l.startTime <= 0 && l.endTime >= endMax)
    .reduce((w, l) => w + l.power * 1000, 0); // LoadStep.power is kW → W
}

/**
 * Nearest of {24, 48, 108}; equidistant ties resolve to the lower voltage
 * (strict `<` keeps the earlier — lower — catalog entry on a tie).
 */
export function snapCatalogVoltage(v: number): number {
  return DC_CATALOG_VOLTAGES.reduce(
    (best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best),
    DC_CATALOG_VOLTAGES[0],
  );
}

/** Build the drawer prefill from live IEEE 485 sizing state. */
export function buildChargerPrefillFromIEEE485(args: {
  loads: LoadStep[];
  systemVoltage: string;
  result: IEEE485Result;
  recharge: RechargeFactor;
}): DcChargerPrefill {
  const { loads, systemVoltage, result, recharge } = args;
  const rawSystemVoltage = Number(systemVoltage);
  const nominalBatteryVoltage = snapCatalogVoltage(rawSystemVoltage);
  const voltageSnapped = !(DC_CATALOG_VOLTAGES as readonly number[]).includes(
    rawSystemVoltage,
  );
  // EBATT-945 §4.5: a sized lithium result seeds its own recharge current as a
  // percentage of the Ah it restores (4 h → 25). Not-sized / refused / absent
  // keep 10/20; the calculator gates the drawer closed in those states.
  const lithium = result.lithiumSizing?.recharge;
  const sizedRate =
    lithium !== undefined &&
    lithium.status === "sized" &&
    lithium.requiredRechargeCurrentA !== null &&
    lithium.ahToRestore > 0
      ? Math.round((lithium.requiredRechargeCurrentA / lithium.ahToRestore) * 100 * 100) / 100
      : null;
  return {
    standingLoadWatts: extractStandingLoadWatts(loads),
    backupMinutes: loads.length ? Math.max(...loads.map((l) => l.endTime)) : 0,
    nominalBatteryVoltage,
    rawSystemVoltage,
    voltageSnapped,
    requiredCapacityAh: result.requiredCellCapacity,
    rechargeRatePercent: sizedRate ?? (recharge === "C/5" ? 20 : 10),
  };
}

/**
 * Map the prefill into the DCSC form override consumed by §4.1. Produces one
 * continuous load row (id 1) at the standing-load watts + backup minutes;
 * depthOfDischargePercent / batteryTemperatureDegreesC / margins are omitted so
 * they keep defaultFormState() values.
 */
export function prefillToFormState(
  p: DcChargerPrefill,
): Partial<DcConfiguratorFormState> {
  return {
    loads: [
      {
        id: 1,
        isContinuous: true,
        powerWatts: p.standingLoadWatts,
        durationMinutes: p.backupMinutes,
      },
    ],
    nominalBatteryVoltage: p.nominalBatteryVoltage,
    rechargeRatePercent: p.rechargeRatePercent,
  };
}
