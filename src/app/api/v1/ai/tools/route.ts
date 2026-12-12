/**
 * GET /api/v1/ai/tools — the AI tools this site exposes (MT-P1B-S5, EBATT-683; ADR-045 rule 3).
 * Anonymous callers allowed, like POST /api/v1/ai/chat: the set depends on the site (Host), not
 * the caller. `tools` is exactly what the chat route's manifest filter enables on this site; each
 * chat lane (anonymous, signed-in, project) registers a subset of it.
 * The owner org's capabilities are not disclosed (SPEC amendment A9): grant membership is
 * evidence-gated business data and no consumer of this route needs it.
 * Error order: 503 (no DB) → auth hard failure (401/403/429) → 500 (tenant or D1 read) → 200.
 */
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { enabledToolNames, loadSiteToolAccess, type SiteToolAccess } from "@/lib/ai/tool-manifest";

export const dynamic = "force-dynamic";

/** The `result` of a 200 response. */
export interface AiToolsResult {
  siteTenantId: string;
  access: SiteToolAccess["kind"];
  /** enabledToolNames(access), sorted. */
  tools: string[];
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getCloudflareEnv<{ DB: D1Database }>();
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  try {
    // Inside the try: resolveTenant throws on a D1 failure, which must still be an envelope (A9).
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const access = await loadSiteToolAccess(env.DB, auth.context.tenantId);
    const result: AiToolsResult = {
      siteTenantId: auth.context.tenantId,
      access: access.kind,
      tools: enabledToolNames(access),
    };
    return apiSuccess(result, { standard: "EBATT-683", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({ event: "ai_tools_manifest_failed", requestId,
      error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "Could not load the tool manifest", { status: 500, requestId });
  }
}
