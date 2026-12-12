/**
 * GET /api/v1/dc-systems/export (EBATT-717 Sprint 2, spec §4/§5).
 * The live operator-custodian dc_systems rows as CSV. Operator-only: the file contains
 * `total_price`, so `requirePlatformRole` is the boundary. Read-only. The export the import
 * expects — it carries the `system_code` the import matches on (sprint 4). Follows
 * src/app/api/v1/cabinets/export/route.ts with the import route's 503/401/403 mapping.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { custodianRowsToCsv, loadCustodianState } from "@/lib/dc-systems/custodian-read";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function csvResponse(body: string, filename: string): Response {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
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

    // The file contains prices: operator staff only.
    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const state = await loadCustodianState(env.DB);
    return csvResponse(custodianRowsToCsv(state.live), "dc-systems-custodian.csv");
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "dc_systems_export_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
