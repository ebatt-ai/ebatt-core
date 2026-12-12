/**
 * POST /api/v1/batteries/select
 * Battery selection: ranked recommendations based on system requirements.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { selectionInputSchema } from "@/lib/batteries/selection-schemas";
import { designLifeRequirementSchema } from "@/lib/batteries/design-life-schemas";
import { selectBatteries } from "@/lib/batteries/selection-engine";
import { batteryVisibility } from "@/lib/batteries/visibility";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

/**
 * EBATT-526: the API accepts a design-life requirement BESIDE the selection
 * input, never inside it (ADR-0009, first guard; spec §2.2 D1). Provenance is
 * caller-stated on this authenticated route by design (spec §2.2 D5, §2.3): no
 * model-callable path reaches it, and a false hard claim only excludes rows from
 * the caller's own result, with a stated cause — so it is not "verified" here.
 */
const selectRequestSchema = selectionInputSchema.extend({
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

    const validation = selectRequestSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid selection criteria", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const { designLifeRequirement, ...criteria } = validation.data;
    const input = { ...criteria, userId: auth.context.userId };
    const visibility = batteryVisibility(tenant);
    // No requirement: the pre-EBATT-526 three-argument call, unchanged.
    const result = designLifeRequirement
      ? await selectBatteries(env.DB, visibility, input, { designLifeRequirement })
      : await selectBatteries(env.DB, visibility, input);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-006A",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "battery_selection_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
