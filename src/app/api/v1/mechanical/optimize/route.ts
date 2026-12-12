/**
 * POST /api/v1/mechanical/optimize
 * Full mechanical optimization pipeline: D1 cabinet ranking → profile
 * generation → room compliance handshake.
 *
 * EBATT-055 Sprint 3.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listCabinets } from "@/lib/cabinets/queries";
import { rankCabinets } from "@/lib/mechanical/cabinet-selector";
import { generateProfilesForCabinet } from "@/lib/mechanical/profiles";
import { validateLayoutsAgainstRoom } from "@/lib/mechanical/room-handshake";
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  MechanicalOptimizationInput,
  MechanicalOptimizationResult,
} from "@/lib/mechanical/types";

export const dynamic = "force-dynamic";

const CABINET_CATEGORIES = ["telecom", "substation", "outdoor", "rack_mount"] as const;

const requestSchema = z.object({
  battery: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
    depth: z.number().positive(),
    name: z.string().optional(),
  }),
  room: z.object({
    width: z.number().positive(),
    length: z.number().positive(),
    height: z.number().positive(),
    obstacles: z
      .array(
        z.object({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          depth: z.number().positive(),
        }),
      )
      .optional(),
  }),
  totalBatteryCount: z.number().int().positive(),
  systemVoltage: z.number().positive(),
  validationMode: z.enum(["strict", "auto_resolve"]).default("strict"),
  maxFallbackAttempts: z.number().int().min(0).max(10).optional(),
  applicationCategory: z.enum(CABINET_CATEGORIES).optional(),
  cabinetFilter: z
    .object({
      categories: z.array(z.enum(CABINET_CATEGORIES)).optional(),
      ids: z.array(z.string()).optional(),
    })
    .optional(),
});

interface Env {
  DB: D1Database;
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = requestSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid optimization input", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const input = validation.data;

    // Fetch all cabinets from D1
    let allCabinets = await listCabinets(env.DB);

    // Apply category filter
    if (input.cabinetFilter?.categories?.length) {
      const allowed = new Set(input.cabinetFilter.categories);
      allCabinets = allCabinets.filter((c) => allowed.has(c.category));
    }

    // Apply ID filter
    if (input.cabinetFilter?.ids?.length) {
      const allowed = new Set(input.cabinetFilter.ids);
      allCabinets = allCabinets.filter((c) => allowed.has(c.id));
    }

    // Rank cabinets
    const ranked = rankCabinets(
      allCabinets,
      input.battery,
      input.totalBatteryCount,
      input.applicationCategory,
    );

    if (ranked.length === 0) {
      return apiError(
        "validation_error",
        "No cabinets in the catalog can accommodate the specified battery dimensions",
        { status: 422, requestId },
      );
    }

    // Use top-ranked cabinet for profile generation
    const topCabinet = ranked[0];
    const profiles = generateProfilesForCabinet(
      topCabinet.template,
      input.battery,
      input.totalBatteryCount,
    );

    // Build optimisation input for room handshake
    const mechInput: MechanicalOptimizationInput = {
      battery: input.battery,
      room: input.room,
      totalBatteryCount: input.totalBatteryCount,
      systemVoltage: input.systemVoltage,
      validationMode: input.validationMode,
      maxFallbackAttempts: input.maxFallbackAttempts,
      applicationCategory: input.applicationCategory,
      cabinetFilter: input.cabinetFilter,
    };

    // Room compliance handshake with fallback candidates
    const candidateTemplates = ranked.map((r) => r.template);
    validateLayoutsAgainstRoom(profiles, mechInput, candidateTemplates);

    // Select best compliant profile (or first if none compliant)
    const bestProfile =
      profiles.find((p) => p.roomCompliant) ?? null;

    const result: MechanicalOptimizationResult = {
      profiles,
      bestProfile,
      candidateCabinetsEvaluated: ranked.length,
      validationMode: input.validationMode,
      processingTimeMs: Math.round(performance.now() - startTime),
    };

    return apiSuccess(result, {
      standard: "EBATT-055",
      requestId,
      responseTimeMs: result.processingTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "mechanical_optimize_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
