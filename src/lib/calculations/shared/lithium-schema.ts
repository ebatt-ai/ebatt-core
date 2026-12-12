/**
 * ADR-077 LFP-1 request schema (EBATT-912).
 *
 * Kept out of `schemas.ts` so that file stays under the 300-line cap. The
 * refusals live here because the #769 load-power loop in `schemas.ts` already
 * establishes the pattern: document-level checks run in the superRefine, before
 * the `hasAnyVoltageWindowInput` early return.
 *
 * `IssueSink` mirrors the project's zod-3/4-neutral pattern
 * (`src/lib/catalogue-review/schemas.ts:70-72`): zod 4's `RefinementCtx` is
 * banned by `zod4-readiness-guard.test.ts`, but this structural type is not.
 */

import { z } from "zod";
import type { IEEE485BatteryType } from "./types";
import { LITHIUM_DEFAULTS } from "./lithium-defaults";

export const lithiumInputSchema = z.object({
  cellsInSeries: z.number().int().positive().optional(),
  usableFraction: z.number().gt(0).lte(1).optional(),
  coldCapacityFraction: z.number().gt(0).lte(1).nullable().optional(),
  endOfLifeFraction: z.number().gt(0).lte(1).optional(),
  continuousC: z.number().positive().optional(),
  shortTimeTiers: z
    .array(
      z.object({
        cRating: z.number().positive(),
        durationSeconds: z.number().positive(),
      }),
    )
    .max(3)
    .nullable()
    .optional(),
  recoverySeconds: z.number().nonnegative().nullable().optional(),
  lowChargeContinuousC: z.number().positive().nullable().optional(),
  rackAh: z.number().positive().optional(),
  minDischargeTemperature: z.number().optional(),
  manufacturer: z.string().max(200).nullable().optional(),
  model: z.string().max(200).nullable().optional(),
  datasheetRevision: z.string().max(200).nullable().optional(),
  currentRatingByTemperature: z
    .array(
      z.object({
        temperatureC: z.number(),
        continuousC: z.number().positive(),
      }),
    )
    .min(1)
    .max(6)
    .nullable()
    .optional(),
  startingCharge: z.number().gt(0).lte(1).optional(),
  maxDischargeTemperature: z.number().optional(),
  cellChemistry: z.string().trim().min(1).max(40).optional(),
  floatVoltage: z.number().positive().optional(),
  cellChargeMaxV: z.number().positive().optional(),
  cellCutoffV: z.number().positive().optional(),
  cellFloatMinV: z.number().positive().optional(),
  cellFloatMaxV: z.number().positive().optional(),
  rechargeTimeHours: z.number().positive().optional(),
  chargeCurrentLimitA: z.number().positive().optional(),
  chargeTemperatureMinC: z.number().optional(),
  chargeTemperatureMaxC: z.number().optional(),
  chargeEfficiencyFactor: z.number().min(1).max(2).optional(),
});

export type LithiumInput = z.infer<typeof lithiumInputSchema>;

interface LithiumRequestShape {
  batteryType: IEEE485BatteryType;
  temperature: number;
  agingFactor?: number;
  minOperatingVoltage?: number;
  cableVoltageDrop?: number;
  lithium?: LithiumInput;
}

interface IssueSink {
  addIssue(issue: { code: "custom"; path: (string | number)[]; message: string }): void;
}

/**
 * The lithium request refusals. MUST be called before `schemas.ts`'
 * `hasAnyVoltageWindowInput` early return: that gate fires for nearly every
 * payload, so a check placed after it never runs.
 */
export function addLithiumIssues(data: LithiumRequestShape, ctx: IssueSink): void {
  if (data.batteryType !== "lithium") {
    if (data.lithium !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lithium"],
        message: 'Lithium sizing options are only valid when batteryType is "lithium".',
      });
    }
    return;
  }
  const floor =
    data.lithium?.minDischargeTemperature ?? LITHIUM_DEFAULTS.minDischargeTemperature;
  if (data.temperature < floor) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["temperature"],
      message: `Temperature ${data.temperature} °C is below the lithium minimum discharge temperature ${floor} °C.`,
    });
  }
  const ratingTable = data.lithium?.currentRatingByTemperature;
  if (ratingTable != null) {
    if (data.lithium?.continuousC !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lithium", "currentRatingByTemperature"],
        message: "Send currentRatingByTemperature or continuousC, not both, for a lithium battery.",
      });
    }
    const temperatures = ratingTable.map((row) => row.temperatureC);
    if (new Set(temperatures).size !== temperatures.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lithium", "currentRatingByTemperature"],
        message: "currentRatingByTemperature allows one row per temperature.",
      });
    }
    if (temperatures.length > 0) {
      const coldest = Math.min(...temperatures);
      if (data.temperature < coldest) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["temperature"],
          message: `Temperature ${data.temperature} °C is below the coldest current-rating row ${coldest} °C.`,
        });
      }
    }
  }
  const startingCharge = data.lithium?.startingCharge;
  if (startingCharge !== undefined) {
    const usable = data.lithium?.usableFraction ?? LITHIUM_DEFAULTS.usableFraction;
    // Same floating-point expression as the engine's effectiveUsable in capacity-sizing.ts:
    // `s <= 1 - u` and `u - (1 - s) <= 0` disagree at boundaries (u=0.9/s=0.1, u=0.8/s=0.2).
    if (usable - (1 - startingCharge) <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lithium", "startingCharge"],
        message: `startingCharge ${startingCharge} is at or below 1 - usableFraction (${(1 - usable).toFixed(2)}): no capacity remains.`,
      });
    }
  }
  const ceiling = data.lithium?.maxDischargeTemperature;
  if (ceiling !== undefined && data.temperature > ceiling) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["temperature"],
      message: `Temperature ${data.temperature} °C is above the maximum discharge temperature ${ceiling} °C.`,
    });
  }
  if (data.agingFactor !== undefined && data.lithium?.endOfLifeFraction !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["agingFactor"],
      message: "Send agingFactor or lithium.endOfLifeFraction, not both, for a lithium battery.",
    });
  }
  if (data.minOperatingVoltage !== undefined) {
    const bus = data.minOperatingVoltage - (data.cableVoltageDrop ?? 0);
    if (bus <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["minOperatingVoltage"],
        message: "minOperatingVoltage less cableVoltageDrop must be positive for a lithium battery.",
      });
    }
  }
  const floatMin = data.lithium?.cellFloatMinV;
  const floatMax = data.lithium?.cellFloatMaxV;
  const hasFloatMin = floatMin !== undefined;
  const hasFloatMax = floatMax !== undefined;
  if (hasFloatMin !== hasFloatMax) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["lithium", "cellFloatMinV"],
      message:
        "Enter cellFloatMinV and cellFloatMaxV together, or neither: a float window needs both limits.",
    });
  } else if (hasFloatMin && hasFloatMax && floatMin >= floatMax) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["lithium", "cellFloatMaxV"],
      message: `cellFloatMaxV ${floatMax} V/cell must be above cellFloatMinV ${floatMin} V/cell.`,
    });
  }
  const chargeMax = data.lithium?.cellChargeMaxV;
  const cutoff = data.lithium?.cellCutoffV;
  if (chargeMax !== undefined && cutoff !== undefined && chargeMax <= cutoff) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["lithium", "cellChargeMaxV"],
      message: `cellChargeMaxV ${chargeMax} V/cell must be above cellCutoffV ${cutoff} V/cell.`,
    });
  }
  const chargeTempMin = data.lithium?.chargeTemperatureMinC;
  const chargeTempMax = data.lithium?.chargeTemperatureMaxC;
  const hasChargeTempMin = chargeTempMin !== undefined;
  const hasChargeTempMax = chargeTempMax !== undefined;
  if (hasChargeTempMin !== hasChargeTempMax) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["lithium", "chargeTemperatureMinC"],
      message:
        "Enter chargeTemperatureMinC and chargeTemperatureMaxC together, or neither: a charge temperature window needs both limits.",
    });
  } else if (hasChargeTempMin && hasChargeTempMax && chargeTempMin >= chargeTempMax) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["lithium", "chargeTemperatureMaxC"],
      message: `chargeTemperatureMaxC ${chargeTempMax} °C must be above chargeTemperatureMinC ${chargeTempMin} °C.`,
    });
  }
}
