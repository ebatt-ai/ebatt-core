/**
 * POST /api/v1/batteries/search/advanced
 * Application-context-aware battery search with weighted scoring.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { selectBatteries } from "@/lib/batteries/selection-engine";
import { batteryVisibility } from "@/lib/batteries/visibility";
import {
  APPLICATION_TYPES,
  CRITICALITY_LEVELS,
} from "@/lib/batteries/selection-schemas";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";
import { designLifeRequirementSchema } from "@/lib/batteries/design-life-schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

const advancedSearchSchema = z.object({
  systemVoltage: z.number().positive("System voltage must be positive").optional(),
  chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
  minCapacityAh: z.number().positive().optional(),
  maxCapacityAh: z.number().positive().optional(),
  dischargeTimeMinutes: z.number().positive().optional(),
  peakCurrentA: z.number().positive().optional(),
  applicationType: z.enum(APPLICATION_TYPES).optional(),
  temperatureMin: z.number().min(-40).max(55).optional(),
  temperatureMax: z.number().min(-40).max(55).optional(),
  criticality: z.enum(CRITICALITY_LEVELS).optional(),
  maxResults: z.number().int().min(1).max(10).default(5),
  // EBATT-526: beside the criteria, never mapped into them (ADR-0009 first guard; spec §2.2 D1).
  designLifeRequirement: designLifeRequirementSchema.optional(),
});

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const tenant = requestTenant(auth);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = advancedSearchSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid search criteria", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const data = validation.data;

    // EBATT-261 (#310): chemistry/application context alone cannot size a bank —
    // the engine needs systemVoltage for series configuration and the
    // compatible-voltage filter. Return a clean guidance hint, never a raw error.
    if (data.systemVoltage === undefined) {
      return apiSuccess(
        {
          recommendation: null,
          alternatives: [],
          metadata: {
            candidatesEvaluated: 0,
            candidatesFiltered: 0,
            processingTimeMs: Math.round(performance.now() - startTime),
          },
          guidance: {
            needsCriteria: true,
            missing: ["systemVoltage"],
            message:
              "Add a system voltage (e.g. 48 V or 125 V) to rank batteries. " +
              "Chemistry and application context alone can't size a battery bank.",
          },
        },
        {
          standard: "EBATT-006C",
          requestId,
          responseTimeMs: Math.round(performance.now() - startTime),
        },
      );
    }

    const input = {
      requiredCapacityAh: data.minCapacityAh ?? 100,
      systemVoltage: data.systemVoltage,
      chemistry: data.chemistry ?? "VRLA",
      dischargeTimeMinutes: data.dischargeTimeMinutes ?? 480,
      peakCurrentA: data.peakCurrentA,
      applicationType: data.applicationType,
      temperatureMin: data.temperatureMin,
      temperatureMax: data.temperatureMax,
      criticality: data.criticality,
      maxResults: data.maxResults,
      userId: auth.context.userId,
    };
    const { designLifeRequirement } = data;
    const visibility = batteryVisibility(tenant);
    // No requirement: the pre-EBATT-526 three-argument call, unchanged.
    const result = designLifeRequirement
      ? await selectBatteries(env.DB, visibility, input, { designLifeRequirement })
      : await selectBatteries(env.DB, visibility, input);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-006C",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "advanced_battery_search_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
