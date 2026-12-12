/**
 * EBATT-945 Sprint 4 — the lithium recharge seed for the Add Charger prefill
 * (spec §4.5, §5 S4 cases 1–3).
 *
 * A sized lithium result seeds its recharge current as a percentage of the Ah
 * it restores; every other result keeps the owner's C/10 → 10 / C/5 → 20 rule.
 * The builder reads only `requiredCellCapacity` and `lithiumSizing.recharge`, so
 * each result is a minimal cast.
 */
import { describe, it, expect } from "vitest";

import type { LoadStep, IEEE485Result } from "@ebatt/types";
import { buildChargerPrefillFromIEEE485 } from "@/lib/dc-systems/ieee485-charger-prefill";

function loadStep(over: Partial<LoadStep>): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0,
    current: 0,
    startTime: 0,
    endTime: 0,
    duration: 0,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "",
    ...over,
  };
}

/** The full-span (5 kW) load used for every case; standingLoadWatts → 5000. */
const LOADS = [loadStep({ id: 1, power: 5, startTime: 0, endTime: 300 })];

/** Minimal result: the one capacity field and an optional recharge block. */
function result(
  requiredCellCapacity: number,
  recharge?: Record<string, unknown>,
): IEEE485Result {
  return {
    requiredCellCapacity,
    ...(recharge === undefined ? {} : { lithiumSizing: { recharge } }),
  } as unknown as IEEE485Result;
}

function rechargeRate(
  rechargeStatus: string,
  requiredRechargeCurrentA: number | null,
  ahToRestore: number,
): Record<string, unknown> {
  return { status: rechargeStatus, requiredRechargeCurrentA, ahToRestore };
}

describe("buildChargerPrefillFromIEEE485 — a sized lithium result", () => {
  it("seeds the recharge current as a percentage of the Ah it restores (4 h → 25)", () => {
    const prefill = buildChargerPrefillFromIEEE485({
      loads: LOADS,
      systemVoltage: "48",
      result: result(121, rechargeRate("sized", 20.8, 83.2)),
      recharge: "C/10",
    });
    expect(prefill.rechargeRatePercent).toBe(25);
    expect(prefill.requiredCapacityAh).toBe(121);
    expect(prefill.standingLoadWatts).toBe(5000);
    expect(prefill.backupMinutes).toBe(300);
  });

  it("halves the recharge time and doubles the rate (2 h → 50)", () => {
    const prefill = buildChargerPrefillFromIEEE485({
      loads: LOADS,
      systemVoltage: "48",
      result: result(121, rechargeRate("sized", 41.6, 83.2)),
      recharge: "C/5",
    });
    // The sized rate wins over the C/5 fallback.
    expect(prefill.rechargeRatePercent).toBe(50);
  });
});

describe("buildChargerPrefillFromIEEE485 — the lead-acid fallback", () => {
  it("keeps C/10 → 10 and C/5 → 20 for a result without lithiumSizing", () => {
    expect(
      buildChargerPrefillFromIEEE485({
        loads: LOADS,
        systemVoltage: "48",
        result: result(701.4),
        recharge: "C/10",
      }).rechargeRatePercent,
    ).toBe(10);
    expect(
      buildChargerPrefillFromIEEE485({
        loads: LOADS,
        systemVoltage: "48",
        result: result(701.4),
        recharge: "C/5",
      }).rechargeRatePercent,
    ).toBe(20);
  });

  it("keeps 10/20 for a not-sized or refused recharge (the calculator gates the drawer)", () => {
    for (const status of ["not-sized", "refused"] as const) {
      expect(
        buildChargerPrefillFromIEEE485({
          loads: LOADS,
          systemVoltage: "48",
          result: result(121, rechargeRate(status, null, 83.2)),
          recharge: "C/10",
        }).rechargeRatePercent,
      ).toBe(10);
      expect(
        buildChargerPrefillFromIEEE485({
          loads: LOADS,
          systemVoltage: "48",
          result: result(121, rechargeRate(status, null, 83.2)),
          recharge: "C/5",
        }).rechargeRatePercent,
      ).toBe(20);
    }
  });

  it("falls back when a sized block restores no Ah or carries no current", () => {
    for (const block of [
      rechargeRate("sized", 20.8, 0),
      rechargeRate("sized", null, 83.2),
    ]) {
      expect(
        buildChargerPrefillFromIEEE485({
          loads: LOADS,
          systemVoltage: "48",
          result: result(121, block),
          recharge: "C/5",
        }).rechargeRatePercent,
      ).toBe(20);
    }
  });
});
