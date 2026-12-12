/**
 * ADR-078 CYC-1 request schema (EBATT-941, spec §4.2).
 *
 * `rapsInputObject` is exported separately from `rapsInputSchema` because
 * `.superRefine` returns a refined schema with no `.shape`; the Sprint 5
 * definitions parity test reads `rapsInputObject.shape` and the route parses
 * with `rapsInputSchema`. The nine lithium keys are picked from
 * `lithiumInputSchema` so the LFP-2 field shapes cannot drift.
 */
import { z } from "zod";
import { lithiumInputSchema } from "./lithium-schema";

export const rapsLithiumSchema = lithiumInputSchema.pick({
  usableFraction: true,
  endOfLifeFraction: true,
  coldCapacityFraction: true,
  continuousC: true,
  shortTimeTiers: true,
  recoverySeconds: true,
  currentRatingByTemperature: true,
  cellChemistry: true,
  maxDischargeTemperature: true,
});

const dailyStepSchema = z
  .object({
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    watts: z.number().positive(),
  })
  .refine((step) => step.endMinute > step.startMinute, {
    message: "Each dailyLoad step must end after it starts.",
    path: ["endMinute"],
  });

export const rapsInputObject = z.object({
  chemistry: z.enum(["vrla", "vla", "lithium"]),
  systemVoltage: z.number().min(12).max(1000),
  temperature: z.number().min(-40).max(60),
  dailyLoad: z.array(dailyStepSchema).min(1).max(48),
  daysOfAutonomy: z.number().positive().optional(),
  generatorControlPoints: z
    .object({
      startSoc: z.number().gt(0).lt(1),
      stopSoc: z.number().gt(0).lte(1),
      serviceIntervalDays: z.number().positive(),
    })
    .optional(),
  maxDepthOfDischarge: z.number().gt(0).lte(1).optional(),
  dailyDepthOfDischargeLimit: z.number().gt(0).lte(1),
  designMargin: z.number().min(0).max(1).optional(),
  temperatureDerate: z.number().gt(0).lte(1).optional(),
  surgeDemand: z
    .object({ watts: z.number().positive(), seconds: z.number().positive() })
    .optional(),
  batteryId: z.number().int().positive().optional(),
  ratedAh100h: z.number().positive().optional(),
  leadAcidShortTimeRating: z
    .object({ amps: z.number().positive(), seconds: z.number().positive() })
    .optional(),
  lithium: rapsLithiumSchema.optional(),
  cycleLife: z
    .object({
      cycles: z.number().positive(),
      rateC: z.number().positive(),
      temperatureC: z.number(),
      depthOfDischarge: z.number().gt(0).lte(1),
      endOfHealthFraction: z.number().gt(0).lte(1),
    })
    .optional(),
  designLifeYears: z.number().positive().optional(),
});

export const rapsInputSchema = rapsInputObject.superRefine((data, ctx) => {
  const leadAcid = data.chemistry !== "lithium";
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  };
  if (leadAcid && data.lithium !== undefined) {
    issue(["lithium"], "Lithium options are only valid when chemistry is lithium.");
  }
  if (!leadAcid) {
    for (const key of ["ratedAh100h", "batteryId", "leadAcidShortTimeRating", "temperatureDerate"] as const) {
      if (data[key] !== undefined) issue([key], `${key} is lead-acid only.`);
    }
  }
  if (
    data.generatorControlPoints !== undefined &&
    (data.daysOfAutonomy !== undefined || data.maxDepthOfDischarge !== undefined)
  ) {
    issue(
      ["generatorControlPoints"],
      "Send generatorControlPoints or daysOfAutonomy/maxDepthOfDischarge, not both.",
    );
  }
  if (data.daysOfAutonomy === undefined && data.generatorControlPoints === undefined) {
    issue(["daysOfAutonomy"], "daysOfAutonomy or generatorControlPoints is required.");
  }
  if (leadAcid && data.generatorControlPoints === undefined && data.maxDepthOfDischarge === undefined) {
    issue(["maxDepthOfDischarge"], "maxDepthOfDischarge is required for lead-acid unless generatorControlPoints is sent.");
  }
  if (data.generatorControlPoints !== undefined &&
      data.generatorControlPoints.startSoc >= data.generatorControlPoints.stopSoc) {
    issue(["generatorControlPoints", "stopSoc"], "stopSoc must be above startSoc.");
  }
  const sorted = [...data.dailyLoad].sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].startMinute < sorted[i - 1].endMinute) {
      issue(["dailyLoad"], `Daily load steps overlap at minute ${sorted[i].startMinute}.`);
    }
  }
});

export type RapsInput = z.infer<typeof rapsInputSchema>;
