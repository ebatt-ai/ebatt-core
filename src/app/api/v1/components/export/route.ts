/**
 * GET /api/v1/components/export: power_components catalogue as canonical CSV
 * (EBATT-580 Sprint 5; cabinets/export precedent). Auth: session or API key;
 * role ≥ admin. Scope = the caller's writable rows (auth.context.tenantId, not
 * the Host-resolved tenant). Query = listComponentsQuerySchema of the list route.
 * Exports only rows listComponents can map (rowToComponentInput); an unmappable
 * D1 row is absent and so cannot round-trip.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { exportComponentsCsv } from "@/lib/components/import-export";
import { listComponentsQuerySchema } from "@/lib/components/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    const parsed = listComponentsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      });
    }
    const { type, sector, review_status, series } = parsed.data;
    const csv = await exportComponentsCsv(env.DB, auth.context.tenantId, { type, sector, reviewStatus: review_status, series });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ebatt-components-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "components_export_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
