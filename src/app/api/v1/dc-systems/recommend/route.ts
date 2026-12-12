/**
 * POST /api/v1/dc-systems/recommend
 * DC power system recommendation (EBATT-304 §4.6, PRD FR-402): computes the
 * 9 sizing outputs, SQL-prefilters the dc_systems D1 catalog, maps rows onto
 * the engine contract, and ranks candidates to cheapest + smallest — each
 * decorated with the FR-402 gate fields (reviewStatus / dataVintage /
 * priceIndicative) and the row's publisher, brand and version
 * (publisherOrgId / publisherName / brandName / systemVersion, EBATT-670) via
 * decorateRecommendation. Composition only: every part is unit-tested upstream
 * (engine, prefilter, row mapper). The pipeline itself now lives in
 * `@/lib/dc-systems/recommend-service` (`runDcSystemRecommendation`), shared
 * with the publisher ranking preview (EBATT-677) so both rank identically.
 * Scaffold mirrors the sibling calculate/route.ts: env-503 / auth-401 /
 * JSON-400 / Zod-400-with-issues / DcSystemEngineError → 400 (never a 500 on a
 * contract failure, the #304 class rule).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { dcSystemRecommendInputSchema } from "@/lib/dc-systems/schemas";
import { runDcSystemRecommendation } from "@/lib/dc-systems/recommend-service";
import { DcSystemEngineError } from "@/lib/calculations/server/dc-system/engine";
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

    const parsed = dcSystemRecommendInputSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid DC system recommendation input", {
        requestId,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    try {
      const { payload } = await runDcSystemRecommendation(env.DB, parsed.data);
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess(payload, { standard: "EBATT-006B", requestId, responseTimeMs });
    } catch (error) {
      if (error instanceof DcSystemEngineError) {
        // Schema already blocks these; defense in depth stays 4xx, never 500.
        return apiError("validation_error", error.message, { requestId });
      }
      throw error; // outer catch logs + returns 500 envelope
    }
  } catch (error) {
    console.error(JSON.stringify({
      event: "dc_system_recommend_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
