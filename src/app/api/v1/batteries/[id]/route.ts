/**
 * GET /api/v1/batteries/:id
 * Battery detail with discharge rates grouped by end-voltage.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getBatteryById } from "@/lib/batteries/queries";
import { getBatteryModuleTables } from "@/lib/batteries/module-tables";
import { batteryVisibility } from "@/lib/batteries/visibility";
import { getProductIdForSpec } from "@/lib/products/queries";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

const idSchema = z.coerce.number().int().positive();

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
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
    const { id: rawId } = await params;
    const idValidation = idSchema.safeParse(rawId);
    if (!idValidation.success) {
      return apiError("validation_error", "Invalid battery ID", {
        requestId,
      });
    }

    const result = await getBatteryById(env.DB, batteryVisibility(tenant), idValidation.data);
    if (!result) {
      return apiError("validation_error", "Battery not found", {
        status: 404,
        requestId,
      });
    }

    // EBATT-940: the printed module tables, beside the battery and its discharge rates.
    const moduleTables = await getBatteryModuleTables(env.DB, idValidation.data);

    // EBATT-687: the registry id, or null when no registered writer has run for this row (SPEC §5 Known gaps).
    const productId = await getProductIdForSpec(env.DB, "batteries", String(idValidation.data));

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess({ ...result, module_tables: moduleTables, product_id: productId }, {
      standard: "EBATT-022",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "battery_detail_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
