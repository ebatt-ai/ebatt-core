/**
 * POST /api/v1/ventilation/design
 * Design a complete ventilation system for a battery room per EN 50272-2.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Takes H2 production rate and base ventilation flow (from the existing
 * H2 venting engine) and returns hybrid split, environmental corrections,
 * fan sizing, aperture calculation, and compliance checks.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { ventilationDesignInputSchema } from "@/lib/ventilation/schemas";
import { designVentilationSystem } from "@/lib/ventilation/ventilation-design";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const ventilationRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkVentilationRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = ventilationRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    ventilationRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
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

    if (!checkVentilationRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Ventilation design rate limit: 20 per minute", {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    // Bridge branch: IEEE 485 → Ventilation (EBATT-203 Sprint 2)
    if (body && typeof body === 'object' && 'bridge' in body) {
      const bridgeInputSchema = z.object({
        ieee485Result: z.object({
          cellsInSeries: z.number().min(1),
          requiredCellCapacity: z.number().min(1),
        }),
        roomParams: z.object({
          roomHeight: z.number().min(1).max(20),
          roomLength: z.number().min(1).max(100),
          roomWidth: z.number().min(1).max(100),
          heightDifference: z.number().min(0.1).max(10).optional(),
          temperatureCelsius: z.number().min(-40).max(60).default(25),
          altitudeMeters: z.number().min(-200).max(3000).default(0),
          chargingMethod: z.enum(["Float", "Boost"]).default("Float"),
        }),
        batteryType: z.string(),
      });

      const bridgeBody = (body as { bridge: unknown }).bridge;
      const bridgeValidation = bridgeInputSchema.safeParse(bridgeBody);
      if (!bridgeValidation.success) {
        return apiError("validation_error", "Invalid bridge input", {
          requestId,
          details: {
            issues: bridgeValidation.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
        });
      }

      const { extractVentilationFromIEEE485 } = await import("@/lib/ventilation/ieee485-bridge");
      const bridgeResult = extractVentilationFromIEEE485(
        bridgeValidation.data.ieee485Result,
        bridgeValidation.data.roomParams,
        bridgeValidation.data.batteryType,
      );

      if (!bridgeResult) {
        return apiError("validation_error", "Chemistry does not produce hydrogen", {
          status: 400,
          requestId,
        });
      }

      const result = designVentilationSystem(bridgeResult.ventilationInput);
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess({ ...result, bridgeData: bridgeResult.bridgeData }, {
        standard: "EN 50272-2",
        requestId,
        responseTimeMs,
      });
    }

    const validation = ventilationDesignInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid ventilation design input", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const result = designVentilationSystem(validation.data);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EN 50272-2",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "ventilation_design_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
