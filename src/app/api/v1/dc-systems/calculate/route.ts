/**
 * POST /api/v1/dc-systems/calculate
 * DC power system sizing: the 9 numeric outputs of the ported engine
 * (EBATT-303 §4.6, PRD FR-401). Mirrors spatial/optimize/route.ts with two
 * deltas: the schema, and DcSystemEngineError → 400 (defense in depth —
 * never a 500 on a contract failure, the #304 class rule).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { dcSystemCalculateInputSchema } from "@/lib/calculations/shared/dc-system-schemas";
import {
  computeDcSystemDemand,
  DcSystemEngineError,
} from "@/lib/calculations/server/dc-system/engine";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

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

    const validation = dcSystemCalculateInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid DC system calculation input", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    try {
      const result = computeDcSystemDemand(validation.data);
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess(result, {
        standard: "EBATT-006B",
        requestId,
        responseTimeMs,
      });
    } catch (error) {
      if (error instanceof DcSystemEngineError) {
        // Schema already blocks these; defense in depth stays 4xx, never 500.
        return apiError("validation_error", error.message, { requestId });
      }
      throw error; // outer catch logs + returns 500 envelope
    }
  } catch (error) {
    console.error(JSON.stringify({
      event: "dc_system_calculate_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
