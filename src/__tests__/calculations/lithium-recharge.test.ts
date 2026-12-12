/**
 * EBATT-945 Sprint 2 — the recharge module's arithmetic, statuses and messages
 * (SPEC §4.3, §5 Sprint 2 cases 2-7).
 */
import { describe, it, expect, vi } from "vitest";

// The module `import "server-only"`, which throws outside a react-server
// condition. MUST precede the subject import.
vi.mock("server-only", () => ({}));

import { sizeLithiumRecharge, type LithiumRechargeInput } from "@/lib/calculations/server/lithium/recharge";
import { LithiumSizingInputError } from "@/lib/calculations/shared/lithium-sizing-types";

const BASE: LithiumRechargeInput = {
  ahToRestore: 83.2,
  modulesInstalled: 3,
  temperatureC: 25,
  continuousLoadA: 10.4,
};

describe("sizeLithiumRecharge — the four charger arms", () => {
  it("should size the charger and the total limit when the limit is met", () => {
    const result = sizeLithiumRecharge({
      ...BASE,
      rechargeTimeHours: 4,
      chargeCurrentLimitPerModuleA: 100,
    });

    expect(result.status).toBe("sized");
    expect(result.requiredRechargeCurrentA).toBeCloseTo(20.8, 10);
    expect(result.chargeCurrentLimitTotalA).toBe(300);
    expect(result.chargeCurrentLimitPerModuleA).toBe(100);
    expect(result.chargerCurrentA).toBeCloseTo(31.2, 10);
    expect(result.messages).toEqual([
      "Charger current 31.2 A = continuous load 10.4 A + recharge current 20.8 A at 4 h; " +
        "within the entered charge current limit 300.0 A (100.0 A per module x 3 installed modules).",
      "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
    ]);
  });

  it("should refuse a recharge time the limit cannot meet and keep the required current out of the field", () => {
    const result = sizeLithiumRecharge({
      ...BASE,
      rechargeTimeHours: 1,
      chargeCurrentLimitPerModuleA: 5,
    });

    expect(result.status).toBe("refused");
    expect(result.requiredRechargeCurrentA).toBeNull();
    expect(result.chargerCurrentA).toBeNull();
    expect(result.chargeCurrentLimitTotalA).toBe(15);
    expect(result.messages).toEqual([
      "Recharge time 1 h cannot be met: it needs 83.2 A, above the entered charge current limit " +
        "15.0 A (5.0 A per module x 3 installed modules).",
      "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
    ]);
  });

  it("should size the charger and stamp the missing limit when no limit is entered", () => {
    const result = sizeLithiumRecharge({ ...BASE, rechargeTimeHours: 4 });

    expect(result.status).toBe("sized");
    expect(result.requiredRechargeCurrentA).toBeCloseTo(20.8, 10);
    expect(result.chargeCurrentLimitTotalA).toBeNull();
    expect(result.chargeCurrentLimitPerModuleA).toBeNull();
    expect(result.chargerCurrentA).toBeCloseTo(31.2, 10);
    expect(result.messages).toEqual([
      "Charger current 31.2 A = continuous load 10.4 A + recharge current 20.8 A at 4 h; " +
        "charge current limit not entered.",
      "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
    ]);
  });

  it("should report not-sized without a recharge time but still disclose an entered limit", () => {
    const result = sizeLithiumRecharge({ ...BASE, chargeCurrentLimitPerModuleA: 100 });

    expect(result.status).toBe("not-sized");
    expect(result.rechargeTimeHours).toBeNull();
    expect(result.requiredRechargeCurrentA).toBeNull();
    expect(result.chargerCurrentA).toBeNull();
    expect(result.chargeCurrentLimitTotalA).toBe(300);
    expect(result.messages).toEqual(["Recharge: not sized — enter a recharge time in hours."]);
  });
});

describe("sizeLithiumRecharge — rounding", () => {
  it("should store 10 dp values and print amperes at one decimal", () => {
    const result = sizeLithiumRecharge({
      ahToRestore: 10,
      modulesInstalled: 1,
      temperatureC: 25,
      continuousLoadA: 0,
      rechargeTimeHours: 3,
    });

    expect(result.requiredRechargeCurrentA).toBe(3.3333333333);
    expect(result.chargerCurrentA).toBe(3.3333333333);
    expect(result.messages[0]).toContain("recharge current 3.3 A");
  });

  it("should print a fractional recharge time as entered", () => {
    const result = sizeLithiumRecharge({
      ahToRestore: 9,
      modulesInstalled: 1,
      temperatureC: 25,
      continuousLoadA: 1,
      rechargeTimeHours: 4.5,
    });

    expect(result.requiredRechargeCurrentA).toBe(2);
    expect(result.chargerCurrentA).toBe(3);
    expect(result.messages[0]).toContain("at 4.5 h");
  });
});

describe("sizeLithiumRecharge — refusals", () => {
  const reject = (overrides: Partial<LithiumRechargeInput>): void => {
    expect(() =>
      sizeLithiumRecharge({ ...BASE, rechargeTimeHours: 4, ...overrides }),
    ).toThrow(LithiumSizingInputError);
  };

  it("should reject an invalid recharge time", () => {
    reject({ rechargeTimeHours: 0 });
    reject({ rechargeTimeHours: Number.NaN });
    reject({ rechargeTimeHours: -1 });
  });

  it("should reject an invalid charge current limit", () => {
    reject({ chargeCurrentLimitPerModuleA: 0 });
    reject({ chargeCurrentLimitPerModuleA: Number.NaN });
  });

  it("should reject a non-positive or fractional modulesInstalled", () => {
    reject({ modulesInstalled: 0 });
    reject({ modulesInstalled: 2.5 });
    reject({ modulesInstalled: Number.NaN });
  });

  it("should reject a negative or non-finite Ah to restore", () => {
    reject({ ahToRestore: -1 });
    reject({ ahToRestore: Number.NaN });
  });

  it("should reject a negative or non-finite continuous load", () => {
    reject({ continuousLoadA: -1 });
    reject({ continuousLoadA: Number.NaN });
  });

  it("should reject a non-finite design temperature", () => {
    reject({ temperatureC: Number.NaN });
  });
});

describe("sizeLithiumRecharge — charge efficiency factor (amendment 4)", () => {
  it("should scale the recharge current by the entered factor and name it", () => {
    const result = sizeLithiumRecharge({
      ahToRestore: 600,
      modulesInstalled: 1,
      temperatureC: 25,
      continuousLoadA: 10,
      rechargeTimeHours: 6,
      chargeEfficiencyFactor: 1.05,
    });

    expect(result.status).toBe("sized");
    expect(result.requiredRechargeCurrentA).toBeCloseTo(105, 10);
    expect(result.chargerCurrentA).toBeCloseTo(115, 10);
    expect(result.chargeEfficiencyFactor).toBe(1.05);
    expect(result.chargeEfficiencyFactorEntered).toBe(true);
    expect(result.messages[0]).toContain("recharge current 105.0 A");
    expect(result.messages[1]).toBe(
      "Recharge current includes the entered charge efficiency factor 1.05 (Ah returned per Ah removed).",
    );
  });

  it("should default to 1.00 and keep every Sprint 2 figure", () => {
    const result = sizeLithiumRecharge({ ...BASE, rechargeTimeHours: 4 });

    expect(result.requiredRechargeCurrentA).toBeCloseTo(20.8, 10);
    expect(result.chargerCurrentA).toBeCloseTo(31.2, 10);
    expect(result.chargeEfficiencyFactor).toBe(1);
    expect(result.chargeEfficiencyFactorEntered).toBe(false);
    expect(result.messages[1]).toBe(
      "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
    );
  });

  it("should refuse against the factored required current and name the factor", () => {
    const result = sizeLithiumRecharge({
      ahToRestore: 600,
      modulesInstalled: 1,
      temperatureC: 25,
      continuousLoadA: 10,
      rechargeTimeHours: 6,
      chargeEfficiencyFactor: 1.05,
      chargeCurrentLimitPerModuleA: 50,
    });

    expect(result.status).toBe("refused");
    expect(result.chargerCurrentA).toBeNull();
    expect(result.messages[0]).toContain("105.0 A");
    expect(result.messages[1]).toBe(
      "Recharge current includes the entered charge efficiency factor 1.05 (Ah returned per Ah removed).",
    );
  });

  it("should reject a factor outside 1..2 or non-finite with the amendment-4 sentence", () => {
    for (const factor of [0.99, 2.01, Number.NaN]) {
      const input = { ...BASE, rechargeTimeHours: 4, chargeEfficiencyFactor: factor };
      expect(() => sizeLithiumRecharge(input)).toThrow(LithiumSizingInputError);
      expect(() => sizeLithiumRecharge(input)).toThrow(
        `chargeEfficiencyFactor ${factor} must be between 1 and 2 (ampere-hours returned per ampere-hour removed).`,
      );
    }
  });
});

describe("sizeLithiumRecharge — charge temperature (SPEC §4.3 S3)", () => {
  it("should block below the entered minimum", () => {
    const result = sizeLithiumRecharge({
      ...BASE,
      temperatureC: -5,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
    });

    expect(result.chargeTemperature).toEqual({
      minC: 0,
      maxC: 45,
      status: "blocked",
      message:
        "Charging is blocked at the design temperature -5 °C: it is below the entered minimum charge temperature 0 °C.",
    });
  });

  it("should block above the entered maximum", () => {
    const result = sizeLithiumRecharge({
      ...BASE,
      temperatureC: 50,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
    });

    expect(result.chargeTemperature?.status).toBe("blocked");
    expect(result.chargeTemperature?.message).toBe(
      "Charging is blocked at the design temperature 50 °C: it is above the entered maximum charge temperature 45 °C.",
    );
  });

  it("should allow inside the window, including either bound", () => {
    for (const temperatureC of [0, 25, 45]) {
      const result = sizeLithiumRecharge({
        ...BASE,
        temperatureC,
        chargeTemperatureMinC: 0,
        chargeTemperatureMaxC: 45,
      });

      expect(result.chargeTemperature?.status).toBe("allowed");
      expect(result.chargeTemperature?.message).toBe(
        `Charging is allowed at the design temperature ${temperatureC} °C, inside the entered charge window 0-45 °C.`,
      );
    }
  });

  it("should report not-checked when no window is entered at any temperature", () => {
    const result = sizeLithiumRecharge({ ...BASE, temperatureC: 80 });

    expect(result.chargeTemperature).toEqual({
      minC: null,
      maxC: null,
      status: "not-checked",
      message: "Charge temperature: not checked — charge temperature limit not entered.",
    });
  });

  it("should reject a half window, min >= max, or a non-finite bound", () => {
    expect(() => sizeLithiumRecharge({ ...BASE, chargeTemperatureMinC: 0 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() => sizeLithiumRecharge({ ...BASE, chargeTemperatureMaxC: 45 })).toThrow(
      LithiumSizingInputError,
    );
    expect(() =>
      sizeLithiumRecharge({ ...BASE, chargeTemperatureMinC: 45, chargeTemperatureMaxC: 45 }),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      sizeLithiumRecharge({ ...BASE, chargeTemperatureMinC: 50, chargeTemperatureMaxC: 45 }),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      sizeLithiumRecharge({
        ...BASE,
        chargeTemperatureMinC: Number.NaN,
        chargeTemperatureMaxC: 45,
      }),
    ).toThrow(LithiumSizingInputError);
  });

  it("should keep a sized charger and a not-sized block alongside a blocked temperature", () => {
    const sized = sizeLithiumRecharge({
      ...BASE,
      temperatureC: -5,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
      rechargeTimeHours: 4,
    });
    expect(sized.status).toBe("sized");
    expect(sized.chargeTemperature?.status).toBe("blocked");
    expect(sized.chargerCurrentA).toBeCloseTo(31.2, 10);

    const notSized = sizeLithiumRecharge({
      ...BASE,
      temperatureC: -5,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
    });
    expect(notSized.status).toBe("not-sized");
    expect(notSized.chargeTemperature?.status).toBe("blocked");
  });
});
