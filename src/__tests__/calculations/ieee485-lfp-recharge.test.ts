/**
 * EBATT-945 Sprint 2 — the recharge block through the real engine (SPEC §5 S2
 * cases 1 and 8, plus the four charger arms).
 *
 * The block is advisory: with and without the recharge keys every sizing field
 * is identical, only `recharge` differs.
 */
import { describe, it, expect, vi } from "vitest";

// The engine and the bridge both `import "server-only"`, which throws outside a
// react-server condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

/** The #3076 case: one 0.4992 kW DC load over 0-480 min at 48 V, 15 cells. */
const case3076 = (): LoadStep[] => [dcLoad(1, 0.4992, 0, 480)];

function sizeLithium(
  loads: LoadStep[],
  options: { query?: LithiumSizingQuery; temperature?: number } = {},
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "lithium",
    options.temperature ?? 25,
    1.1,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    options.query,
  );
  expect(r, "engine returned null for lithium").not.toBeNull();
  return r!;
}

/** The block without the EBATT-945 field, for the advisory deep-equal. */
function withoutRecharge(
  block: IEEE485LithiumSizing,
): Omit<IEEE485LithiumSizing, "recharge"> {
  const copy = { ...block };
  delete copy.recharge;
  return copy;
}

describe("EBATT-945 engine — the recharge block is advisory", () => {
  it("should leave every sizing field identical with and without the recharge keys", () => {
    const without = sizeLithium(case3076(), { query: { cellsInSeries: 15 } });
    const withKeys = sizeLithium(case3076(), {
      query: {
        cellsInSeries: 15,
        rechargeTimeHours: 4,
        chargeCurrentLimitA: 100,
        chargeTemperatureMinC: 0,
        chargeTemperatureMaxC: 45,
      },
    });
    const a = without.lithiumSizing!;
    const b = withKeys.lithiumSizing!;

    expect(withoutRecharge(b)).toEqual(withoutRecharge(a));
    expect(a.recharge?.status).toBe("not-sized");
    expect(b.recharge?.status).toBe("sized");
  });
});

describe("EBATT-945 engine — the four charger arms", () => {
  it("should size the #3076 charger at 31.2 A within the 300 A limit", () => {
    const block = sizeLithium(case3076(), {
      query: { cellsInSeries: 15, rechargeTimeHours: 4, chargeCurrentLimitA: 100 },
    }).lithiumSizing!;
    const recharge = block.recharge!;

    expect(recharge.status).toBe("sized");
    expect(recharge.ahToRestore).toBeCloseTo(83.2, 10);
    expect(recharge.continuousLoadA).toBeCloseTo(10.4, 10);
    expect(recharge.requiredRechargeCurrentA).toBeCloseTo(20.8, 10);
    expect(recharge.chargeCurrentLimitTotalA).toBe(300);
    expect(recharge.chargerCurrentA).toBeCloseTo(31.2, 10);
    expect(recharge.messages[0]).toContain("within the entered charge current limit 300.0 A");
  });

  it("should refuse a 1 h time against a 5 A per-module limit", () => {
    const recharge = sizeLithium(case3076(), {
      query: { cellsInSeries: 15, rechargeTimeHours: 1, chargeCurrentLimitA: 5 },
    }).lithiumSizing!.recharge!;

    expect(recharge.status).toBe("refused");
    expect(recharge.chargerCurrentA).toBeNull();
    expect(recharge.messages[0]).toContain("83.2 A");
    expect(recharge.messages[0]).toContain("15.0 A");
  });

  it("should size the charger and stamp the missing limit when no limit is entered", () => {
    const recharge = sizeLithium(case3076(), {
      query: { cellsInSeries: 15, rechargeTimeHours: 4 },
    }).lithiumSizing!.recharge!;

    expect(recharge.status).toBe("sized");
    expect(recharge.chargeCurrentLimitTotalA).toBeNull();
    expect(recharge.chargerCurrentA).toBeCloseTo(31.2, 10);
    expect(recharge.messages[0]).toContain("charge current limit not entered");
  });

  it("should report not-sized when only the limit is entered", () => {
    const recharge = sizeLithium(case3076(), {
      query: { cellsInSeries: 15, chargeCurrentLimitA: 100 },
    }).lithiumSizing!.recharge!;

    expect(recharge.status).toBe("not-sized");
    expect(recharge.chargerCurrentA).toBeNull();
    expect(recharge.messages).toEqual(["Recharge: not sized — enter a recharge time in hours."]);
  });
});

describe("EBATT-945 engine — charge temperature and efficiency factor", () => {
  it("should block -5 °C below a 0/45 window and not-check the no-window case", () => {
    const blocked = sizeLithium(case3076(), {
      temperature: -5,
      query: { cellsInSeries: 15, chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 },
    }).lithiumSizing!.recharge!;

    expect(blocked.chargeTemperature?.status).toBe("blocked");
    expect(blocked.chargeTemperature?.message).toBe(
      "Charging is blocked at the design temperature -5 °C: it is below the entered minimum charge temperature 0 °C.",
    );

    const base = sizeLithium(case3076(), { query: { cellsInSeries: 15 } }).lithiumSizing!.recharge!;
    expect(base.chargeTemperature?.status).toBe("not-checked");
    expect(base.chargeTemperature?.message).toContain("charge temperature limit not entered");
  });

  it("should scale the #3076 figures by an entered factor", () => {
    const recharge = sizeLithium(case3076(), {
      query: {
        cellsInSeries: 15,
        rechargeTimeHours: 4,
        chargeCurrentLimitA: 100,
        chargeEfficiencyFactor: 1.05,
      },
    }).lithiumSizing!.recharge!;

    expect(recharge.status).toBe("sized");
    expect(recharge.requiredRechargeCurrentA).toBeCloseTo(21.84, 10);
    expect(recharge.chargerCurrentA).toBeCloseTo(32.24, 10);
    expect(recharge.chargeEfficiencyFactor).toBe(1.05);
    expect(recharge.chargeEfficiencyFactorEntered).toBe(true);
    expect(recharge.messages[1]).toBe(
      "Recharge current includes the entered charge efficiency factor 1.05 (Ah returned per Ah removed).",
    );
  });
});

describe("EBATT-945 engine — lead-acid is unchanged", () => {
  it("should carry no lithiumSizing block and no recharge key anywhere", () => {
    const r = calculateIEEE485BatterySize(
      case3076(),
      "vrla",
      25,
      1.15,
      48,
      undefined,
      undefined,
      undefined,
      "no-model",
      undefined,
      undefined,
    );

    expect(r).not.toBeNull();
    expect(r!.lithiumSizing).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('"recharge"');
  });
});
