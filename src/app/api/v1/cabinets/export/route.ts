/**
 * GET /api/v1/cabinets/export
 * Export the cabinet catalog as CSV (all rows, optional ?category= filter).
 * Authenticated (any role — read access is not privileged, mirrors battery export).
 * EBATT-295 Sprint 4. Two deliberate divergences from batteries/export
 * (EBATT-022): NO ?type= query param (cabinets has a single type) and NO
 * resolveTenant call (cabinets is a global reference table with no tenant_id
 * column). The private csvResponse helper is re-declared locally rather than
 * extracted for two call sites, matching the battery export convention.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import { listCabinets } from "@/lib/cabinets/queries";
import { listCabinetsQuerySchema } from "@/lib/cabinets/schemas";
import { CABINET_CATEGORIES } from "@/lib/cabinets/types";
import { cabinetsToCsv } from "@/lib/cabinets/import-export";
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

    const categoryParam = request.nextUrl.searchParams.get("category");
    const parsed = listCabinetsQuerySchema.safeParse({
      category: categoryParam ?? undefined,
    });
    if (!parsed.success) {
      return apiError(
        "validation_error",
        `Invalid category. Must be one of: ${CABINET_CATEGORIES.join(", ")}`,
        { requestId },
      );
    }

    const rows = await listCabinets(env.DB, parsed.data.category, "all");
    const dateStr = new Date().toISOString().slice(0, 10);
    return csvResponse(cabinetsToCsv(rows), `ebatt-cabinets-${dateStr}.csv`);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "cabinet_export_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
