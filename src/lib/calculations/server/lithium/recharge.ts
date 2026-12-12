/**
 * EBATT-945 Sprint 2 — lithium recharge sizing (SPEC §4.3).
 *
 * Sized from the finished battery result: the duty-cycle ampere-hours removed
 * are restored in the entered recharge time, the resulting recharge current is
 * checked against the entered per-module charge current limit x installed
 * modules, and the charger current adds the continuous load. Advisory only: the
 * module computes no capacity and never feeds `sizeLithiumStandby`.
 *
 * Resolved wording note (SPEC §4.1 vs §4.3): the required recharge current is
 * computed to compare against the limit and to print in the refusal message,
 * but the returned field is null unless `status` is "sized", because §4.1's
 * field JSDoc is normative ("null when not sized or refused").
 *
 * Sprint 3 (amendment 4): an optional charge efficiency factor scales the
 * recharge current only (`ahToRestore * factor / hours`); `ahToRestore` stays
 * the Ah removed. Absent = 1, so every Sprint 2 figure is unchanged.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import {
  LithiumSizingInputError,
  type LithiumChargeTemperature,
  type LithiumRechargeResult,
} from "@/lib/calculations/shared/lithium-sizing-types";

export interface LithiumRechargeInput {
  /** The sized result's totalAhRemoved. */
  ahToRestore: number;
  /** The sized result's racksInstalled (a rack is one module). */
  modulesInstalled: number;
  /** The request's design temperature, °C. */
  temperatureC: number;
  /** The duty-cycle current at the end of the last step, A. */
  continuousLoadA: number;
  rechargeTimeHours?: number;
  chargeCurrentLimitPerModuleA?: number;
  chargeTemperatureMinC?: number;
  chargeTemperatureMaxC?: number;
  /** Ah returned per Ah removed, 1-2; absent = 1. */
  chargeEfficiencyFactor?: number;
}

const EPS = 1e-9;

const roundTo = (value: number, decimals: number): number =>
  Math.round((value + Number.EPSILON) * 10 ** decimals) / 10 ** decimals;

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new LithiumSizingInputError(`${name} must be a finite number`);
  }
}

/** SPEC §4.3 S3: evaluate the design temperature against the entered charge window. */
function evaluateChargeTemperature(
  temperatureC: number,
  minC: number | undefined,
  maxC: number | undefined,
): LithiumChargeTemperature {
  if (minC === undefined || maxC === undefined) {
    return {
      minC: null,
      maxC: null,
      status: "not-checked",
      message: "Charge temperature: not checked — charge temperature limit not entered.",
    };
  }
  const t = String(temperatureC);
  const min = String(minC);
  const max = String(maxC);
  if (temperatureC < minC - EPS) {
    return {
      minC,
      maxC,
      status: "blocked",
      message:
        `Charging is blocked at the design temperature ${t} °C: it is below the entered ` +
        `minimum charge temperature ${min} °C.`,
    };
  }
  if (temperatureC > maxC + EPS) {
    return {
      minC,
      maxC,
      status: "blocked",
      message:
        `Charging is blocked at the design temperature ${t} °C: it is above the entered ` +
        `maximum charge temperature ${max} °C.`,
    };
  }
  return {
    minC,
    maxC,
    status: "allowed",
    message: `Charging is allowed at the design temperature ${t} °C, inside the entered charge window ${min}-${max} °C.`,
  };
}

/**
 * Sizes the charger for a finished lithium result (SPEC §4.3): `sized`,
 * `not-sized` (no recharge time) or `refused` (the limit cannot meet the time).
 * @throws LithiumSizingInputError on a non-finite, negative or non-positive input.
 */
export function sizeLithiumRecharge(input: LithiumRechargeInput): LithiumRechargeResult {
  const {
    ahToRestore,
    modulesInstalled,
    temperatureC,
    continuousLoadA,
    rechargeTimeHours,
    chargeCurrentLimitPerModuleA,
    chargeTemperatureMinC,
    chargeTemperatureMaxC,
    chargeEfficiencyFactor,
  } = input;

  // Validation (SPEC §4.3): the charger inputs, then the Sprint 3 charge window
  // and efficiency factor.
  assertFinite(ahToRestore, "ahToRestore");
  if (ahToRestore < 0) {
    throw new LithiumSizingInputError("ahToRestore must not be negative");
  }
  if (!Number.isInteger(modulesInstalled) || modulesInstalled <= 0) {
    throw new LithiumSizingInputError("modulesInstalled must be a positive integer");
  }
  assertFinite(continuousLoadA, "continuousLoadA");
  if (continuousLoadA < 0) {
    throw new LithiumSizingInputError("continuousLoadA must not be negative");
  }
  assertFinite(temperatureC, "temperatureC");
  if (rechargeTimeHours !== undefined) {
    assertFinite(rechargeTimeHours, "rechargeTimeHours");
    if (rechargeTimeHours <= 0) {
      throw new LithiumSizingInputError("rechargeTimeHours must be positive");
    }
  }
  if (chargeCurrentLimitPerModuleA !== undefined) {
    assertFinite(chargeCurrentLimitPerModuleA, "chargeCurrentLimitPerModuleA");
    if (chargeCurrentLimitPerModuleA <= 0) {
      throw new LithiumSizingInputError("chargeCurrentLimitPerModuleA must be positive");
    }
  }
  if (chargeEfficiencyFactor !== undefined) {
    if (
      !Number.isFinite(chargeEfficiencyFactor) ||
      chargeEfficiencyFactor < 1 ||
      chargeEfficiencyFactor > 2
    ) {
      throw new LithiumSizingInputError(
        `chargeEfficiencyFactor ${chargeEfficiencyFactor} must be between 1 and 2 ` +
          "(ampere-hours returned per ampere-hour removed).",
      );
    }
  }
  if (chargeTemperatureMinC !== undefined) {
    assertFinite(chargeTemperatureMinC, "chargeTemperatureMinC");
  }
  if (chargeTemperatureMaxC !== undefined) {
    assertFinite(chargeTemperatureMaxC, "chargeTemperatureMaxC");
  }
  if ((chargeTemperatureMinC === undefined) !== (chargeTemperatureMaxC === undefined)) {
    throw new LithiumSizingInputError(
      "chargeTemperatureMinC and chargeTemperatureMaxC must be entered together",
    );
  }
  if (
    chargeTemperatureMinC !== undefined &&
    chargeTemperatureMaxC !== undefined &&
    chargeTemperatureMinC >= chargeTemperatureMaxC
  ) {
    throw new LithiumSizingInputError(
      "chargeTemperatureMinC must be below chargeTemperatureMaxC",
    );
  }

  const perModule = chargeCurrentLimitPerModuleA;
  const factorEntered = chargeEfficiencyFactor !== undefined;
  const factor = chargeEfficiencyFactor ?? 1;
  const limitTotal =
    perModule === undefined ? null : roundTo(perModule * modulesInstalled, 10);

  let status: LithiumRechargeResult["status"];
  let requiredRechargeCurrentA: number | null = null;
  let chargerCurrentA: number | null = null;
  let messages: string[];

  if (rechargeTimeHours === undefined) {
    status = "not-sized";
    messages = ["Recharge: not sized — enter a recharge time in hours."];
  } else {
    const required = roundTo((ahToRestore * factor) / rechargeTimeHours, 10);
    const hours = String(rechargeTimeHours);
    if (perModule !== undefined && limitTotal !== null && required > limitTotal + EPS) {
      status = "refused";
      messages = [
        `Recharge time ${hours} h cannot be met: it needs ${required.toFixed(1)} A, ` +
          `above the entered charge current limit ${limitTotal.toFixed(1)} A ` +
          `(${perModule.toFixed(1)} A per module x ${modulesInstalled} installed modules).`,
      ];
    } else {
      const chargerCurrent = roundTo(continuousLoadA + required, 10);
      status = "sized";
      requiredRechargeCurrentA = required;
      chargerCurrentA = chargerCurrent;
      const head =
        `Charger current ${chargerCurrent.toFixed(1)} A = ` +
        `continuous load ${continuousLoadA.toFixed(1)} A + ` +
        `recharge current ${required.toFixed(1)} A at ${hours} h; `;
      messages =
        perModule !== undefined && limitTotal !== null
          ? [
              `${head}within the entered charge current limit ${limitTotal.toFixed(1)} A ` +
                `(${perModule.toFixed(1)} A per module x ${modulesInstalled} installed modules).`,
            ]
          : [`${head}charge current limit not entered.`];
    }
  }

  // Amendment 4: a sized or refused recharge appends exactly one factor sentence.
  if (status !== "not-sized") {
    messages.push(
      factorEntered
        ? `Recharge current includes the entered charge efficiency factor ${factor.toFixed(2)} (Ah returned per Ah removed).`
        : "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
    );
  }

  return {
    ahToRestore,
    continuousLoadA,
    rechargeTimeHours: rechargeTimeHours ?? null,
    requiredRechargeCurrentA,
    chargeCurrentLimitPerModuleA: perModule ?? null,
    chargeCurrentLimitTotalA: limitTotal,
    chargerCurrentA,
    status,
    messages,
    chargeEfficiencyFactor: factor,
    chargeEfficiencyFactorEntered: factorEntered,
    chargeTemperature: evaluateChargeTemperature(
      temperatureC,
      chargeTemperatureMinC,
      chargeTemperatureMaxC,
    ),
  };
}
