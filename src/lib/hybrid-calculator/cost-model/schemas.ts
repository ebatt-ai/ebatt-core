/**
 * Zod Schemas — EBATT-107 Sprint 2
 *
 * Validation schemas for cost analysis API requests.
 */

import { z } from 'zod';

/** POST body for /api/v1/hybrid/cost-analysis */
export const costAnalysisRequestSchema = z.object({
  /** Simulation ID to run cost analysis against */
  simulationId: z.string().min(1, 'simulationId is required'),

  /** Optional regional preset ID (global, sub-saharan-africa, southeast-asia) */
  regionId: z.string().optional(),

  /** Optional ISO 3166-1 alpha-2 country override (EBATT-227 Sprint 2) */
  countryCode: z.string().min(2).max(8).optional(),

  /** Optional sub-national code override (EBATT-227 Sprint 2) */
  regionCode: z.string().min(2).max(64).optional(),

  /** Optional cost parameter overrides — merged on top of regional defaults */
  configOverrides: z.object({
    pvCostPerKWp: z.number().positive().optional(),
    battCostPerKWh: z.number().positive().optional(),
    genCostPerKW: z.number().positive().optional(),
    bosMultiplier: z.number().min(0).max(1).optional(),
    discountRate: z.number().min(0).max(1).optional(),
    projectLifetimeYears: z.number().int().positive().max(50).optional(),
    batteryLifetimeYears: z.number().int().positive().max(30).optional(),
    pvOMPercent: z.number().min(0).max(1).optional(),
    battOMPercent: z.number().min(0).max(1).optional(),
    genOMPerHour: z.number().min(0).optional(),
    genOMPercent: z.number().min(0).max(1).optional(),
    batteryCapacityKwhOverride: z.number().positive().optional(),
  }).optional(),
});

export type CostAnalysisRequest = z.infer<typeof costAnalysisRequestSchema>;
