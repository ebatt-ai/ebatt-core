/**
 * POST /api/v1/publisher/standard-systems/ranking-preview
 *
 * A C1 publisher member sends the same body it would send to
 * POST /api/v1/dc-systems/recommend and previews how the public recommender
 * ranks its rows against the whole catalogue (EBATT-677 Sprint 2, spec §4.4).
 *
 * `recommendation` is produced by the same `runDcSystemRecommendation` as
 * /recommend, so the two are identical by construction. `ownRowIds` and
 * `ownPicks` cover only the caller's **published** rows from an **active** org
 * (the prefilter's semantics, queries.ts:76), so a pending row is not
 * previewed — exactly as /recommend would not serve it. No information beyond
 * what /recommend already returns to any authenticated caller is exposed.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { DcSystemEngineError } from "@/lib/calculations/server/dc-system/engine";
import { runDcSystemRecommendation } from "@/lib/dc-systems/recommend-service";
import {
  PUBLISHER_READ_ROLES,
  resolvePublisherCaller,
  resolvePublisherEnv,
} from "@/lib/dc-systems/publisher-route-auth";
import { dcSystemRecommendInputSchema } from "@/lib/dc-systems/schemas";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolvePublisherEnv(requestId);
    if ("refusal" in env) return env.refusal;
    const caller = await resolvePublisherCaller(request, env, requestId, PUBLISHER_READ_ROLES);
    if ("refusal" in caller) return caller.refusal;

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
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      });
    }

    try {
      const run = await runDcSystemRecommendation(env.DB, parsed.data);
      const ownRowIds = run.rows
        .filter((row) => row.publisher_org_id === caller.orgId)
        .map((row) => row.id)
        .sort((a, b) => a - b);
      const { cheapest, smallest } = run.payload.recommendation;
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess(
        {
          ...run.payload,
          ownRowIds,
          ownPicks: {
            cheapest: cheapest?.publisherOrgId === caller.orgId,
            smallest: smallest?.publisherOrgId === caller.orgId,
          },
        },
        { standard: "EBATT-677", requestId, responseTimeMs },
      );
    } catch (error) {
      if (error instanceof DcSystemEngineError) {
        return apiError("validation_error", error.message, { requestId });
      }
      throw error; // outer catch logs + returns the 500 envelope
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "publisher_ranking_preview_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
