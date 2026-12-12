/**
 * Zod schemas for POST /api/v1/racks/optimize (EBATT-298).
 * Mirrors the shared-schema convention of ieee485InputSchema /
 * h2VentingInputSchema (src/lib/calculations/shared/schemas.ts).
 */
import { z } from "zod";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

/**
 * Seismic demand classes accepted as input, and the ordinal rank used for
 * meets-or-exceeds comparison against catalog seismic_rating strings.
 * Covers both vocabularies present in the seeded catalog (migration 0062:
 * UBC Zone 1/2/4, IEEE 693 Low/Moderate) plus their obvious siblings.
 * NOTE: the cross-vocabulary ranks are a conservative engineering judgement,
 * NOT read from a standard (same posture as MAX_DESIGN_BATTERY_COUNT,
 * src/lib/spatial/constants.ts L52–59) — domain expert review recommended.
 */
export const SEISMIC_CLASSES = [
  "UBC Zone 1",
  "UBC Zone 2",
  "UBC Zone 3",
  "UBC Zone 4",
  "IEEE 693 Low",
  "IEEE 693 Moderate",
  "IEEE 693 High",
] as const;
export type SeismicClass = (typeof SEISMIC_CLASSES)[number];

/** Ordinal rank per class. Unknown/unlisted rating strings rank as null (unrated). */
export const SEISMIC_RANK: Record<SeismicClass, number> = {
  "UBC Zone 1": 1,
  "UBC Zone 2": 2,
  "UBC Zone 3": 3,
  "UBC Zone 4": 4,
  "IEEE 693 Low": 1,
  "IEEE 693 Moderate": 3,
  "IEEE 693 High": 4,
};

export const rackOptimizeInputSchema = z.object({
  battery: z.object({
    widthMm: z.number().min(50).max(2000),
    depthMm: z.number().min(50).max(2000),
    heightMm: z.number().min(50).max(1000),
    // Required: rack mode refuses batteries without a weight rather than guess
    // (battery weight_kg is nullable upstream — user-battery-bridge.ts L81).
    weightKg: z.number().positive().max(1000),
    count: z.number().int().positive().max(MAX_DESIGN_BATTERY_COUNT),
  }),
  room: z.object({
    lengthM: z.number().positive().max(100),
    widthM: z.number().positive().max(100),
    heightM: z.number().positive().max(20),
  }),
  systemVoltage: z.number().positive(),
  seismicRequirement: z.enum(SEISMIC_CLASSES).optional(),
  weights: z
    .object({
      spaceUtilization: z.number().min(0).max(1).optional(),
      accessibility: z.number().min(0).max(1).optional(),
      compliance: z.number().min(0).max(1).optional(),
    })
    .optional(),
  maxCandidates: z.number().int().min(1).max(25).optional(),
});

export type RackOptimizeInput = z.infer<typeof rackOptimizeInputSchema>;
