/**
 * GET /api/v1/components: power_components catalogue list (EBATT-570 Sprint 4).
 * Anon-allowed and dark-launched (PRD v2 §4.1, §6.8): answers before any seed
 * row exists. Tenant from Host (resolveTenant) for anonymous reads; a presented
 * API key is validated and its request tenant used (EBATT-636); visibility is the
 * site view: the tenant's catalog_scope plus the site owner's overlay (EBATT-688).
 * no-store via apiSuccess: an admin PATCH must show on the next GET.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest, isApiKeyRequest, requestTenant } from "@/lib/api/auth-middleware";
import { resolveTenant, tenantCatalogScope } from "@/lib/api/tenant";
import { listComponents } from "@/lib/components/queries";
import { listComponentsQuerySchema } from "@/lib/components/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    // MT-P0-S1: a presented API key must be validated, never ignored — otherwise
    // a key issued for another site would read this site's catalogue through Host.
    const keyAuth = isApiKeyRequest(request) ? await authenticateRequest(request, env) : null;
    if (keyAuth !== null && !keyAuth.success) {
      return apiError("authentication_error", keyAuth.error, { status: keyAuth.status, requestId });
    }
    const parsed = listComponentsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      });
    }
    const tenant =
      keyAuth !== null && keyAuth.success
        ? requestTenant(keyAuth)
        : await resolveTenant(request, env);
    const { type, sector, review_status, series } = parsed.data;
    const components = await listComponents(
      env.DB, tenant.id, { type, sector, reviewStatus: review_status, series }, tenantCatalogScope(tenant), "site",
    );
    return apiSuccess(
      { components, total: components.length },
      { standard: "EBATT-570", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "components_list_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
