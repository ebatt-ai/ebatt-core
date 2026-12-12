/**
 * POST /api/v1/spatial/validate
 * Clearance validation: checks placements against IEEE 484 / NEC 480.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { clearanceValidationSchema } from "@/lib/spatial/schemas";
import { validateClearances } from "@/lib/spatial/clearance-validator";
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

    const validation = clearanceValidationSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid clearance validation input", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const result = validateClearances(validation.data);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-006B",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "spatial_validate_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
