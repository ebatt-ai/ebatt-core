/**
 * Zod schemas for POST /api/v1/dc-systems/calculate (EBATT-303).
 * Mirrors the shared-schema convention of rackOptimizeInputSchema
 * (src/lib/calculations/shared/rack-config-schemas.ts). Client-safe:
 * temperature VALUES and DoD presets only — proprietary correction
 * FACTORS live server-only in ../server/dc-system/tables.ts (spec §2.5).
 */
import { z } from "zod";

/** The 9 tabulated temperatures. VALUES are client-safe; the correction
 *  FACTORS are proprietary and live server-only (spec §2.5). */
export const DC_TEMPERATURE_DEGREES_C = [-5, 0, 5, 10, 15, 20, 25, 30, 35] as const;

/** docs/dc-systems/depth_of_discharge.csv — effective usable percentages. */
export const DC_DOD_PRESETS = [
  { description: "Deep", depthPercent: 95 },
  { description: "Optimum", depthPercent: 85 },
  { description: "Shallow", depthPercent: 75 },
] as const;

export const dcLoadSchema = z.object({
  isContinuous: z.boolean(),
  powerWatts: z.number().positive().max(10_000_000),
  durationMinutes: z.number().positive().max(99_999),
  startMinutes: z.number().nonnegative().optional(),
  stopMinutes: z.number().positive().optional(),
});

export const dcSystemCalculateInputSchema = z
  .object({
    nominalBatteryVoltage: z.number().int().positive().max(1_000),
    futureGrowthContingencyPercent: z.number().min(0).max(100),
    designMarginPercent: z.number().min(0).max(100),
    batteryTemperatureDegreesC: z
      .number()
      .refine((v) => (DC_TEMPERATURE_DEGREES_C as readonly number[]).includes(v), {
        message: "Temperature must be one of the tabulated values",
      }),
    depthOfDischargePercent: z.number().min(1).max(100),
    rechargeRatePercent: z.number().min(1).max(100),
    loads: z.array(dcLoadSchema).min(1).max(50),
  })
  .refine((data) => data.loads.filter((l) => l.isContinuous).length === 1, {
    message: "Exactly one continuous load is required",
    path: ["loads"],
  });

export type DcSystemCalculateInputParsed = z.infer<typeof dcSystemCalculateInputSchema>;
