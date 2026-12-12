/**
 * GET /api/v1/batteries/export
 * Export battery catalog or discharge rates as CSV.
 * Query params: ?type=batteries|discharge_rates, optional filters.
 * Authenticated (not admin-only — read access is not privileged).
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import { batteryListQuerySchema } from "@/lib/batteries/schemas";
import { getBatteries, getBatchDischargeRates } from "@/lib/batteries/queries";
import { batteryVisibility, type BatteryVisibility } from "@/lib/batteries/visibility";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

const EXPORT_TYPES = ["batteries", "discharge_rates"] as const;
type ExportType = (typeof EXPORT_TYPES)[number];

const BATTERY_CSV_HEADERS = [
  "manufacturer",
  "model_name",
  "product_range",
  "chemistry",
  "nominal_voltage",
  "cell_count",
  "nominal_capacity_ah",
  "weight_kg",
  "length_mm",
  "width_mm",
  "height_mm",
  "design_life_years",
  // EBATT-715 Sprint 5: the DV-3 rating basis (no review_status column is exported).
  "capacity_rate_hours",
  "end_cell_voltage",
  "capacity_ref_temp_c",
];

const DISCHARGE_CSV_HEADERS = [
  "model_name",
  "end_voltage_vpc",
  "duration_minutes",
  "amps",
];

function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvLine(fields: (string | number | null | undefined)[]): string {
  return fields.map(escapeCsvField).join(",");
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

    const tenant = requestTenant(auth);

    const url = new URL(request.url);
    const exportType = url.searchParams.get("type") as ExportType | null;
    if (!exportType || !EXPORT_TYPES.includes(exportType)) {
      return apiError(
        "validation_error",
        "Query parameter 'type' is required. Must be 'batteries' or 'discharge_rates'.",
        { requestId },
      );
    }

    const dateStr = new Date().toISOString().slice(0, 10);

    if (exportType === "batteries") {
      return await exportBatteries(env.DB, batteryVisibility(tenant), url, dateStr);
    }
    return await exportDischargeRates(env.DB, batteryVisibility(tenant), url, dateStr);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "battery_export_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

async function exportBatteries(
  db: D1Database,
  visibility: BatteryVisibility,
  url: URL,
  dateStr: string,
): Promise<Response> {
  // Build filter query from URL params (exclude pagination — export gets all)
  const rawQuery: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key !== "type") {
      rawQuery[key] = value;
    }
  }

  // Validate filters only (schema defaults handle sort/order)
  const validation = batteryListQuerySchema.safeParse(rawQuery);
  // Override pagination to get all results (schema max is 100, export needs more)
  const query = validation.success
    ? { ...validation.data, page: 1, limit: 10000 }
    : { page: 1, limit: 10000, sort: "model_name" as const, order: "asc" as const };

  const { batteries } = await getBatteries(db, visibility, query);

  const lines: string[] = [BATTERY_CSV_HEADERS.join(",")];
  for (const b of batteries) {
    lines.push(
      buildCsvLine([
        b.manufacturer,
        b.model_name,
        b.product_range,
        b.chemistry,
        b.nominal_voltage,
        b.cell_count,
        b.nominal_capacity_ah,
        b.weight_kg,
        b.dimensions.length_mm,
        b.dimensions.width_mm,
        b.dimensions.height_mm,
        b.design_life_years,
        b.rating_basis?.capacity_rate_hours ?? null,
        b.rating_basis?.end_cell_voltage ?? null,
        b.rating_basis?.capacity_ref_temp_c ?? null,
      ]),
    );
  }

  return csvResponse(lines.join("\n") + "\n", `ebatt-batteries-${dateStr}.csv`);
}

async function exportDischargeRates(
  db: D1Database,
  visibility: BatteryVisibility,
  url: URL,
  dateStr: string,
): Promise<Response> {
  // Get all batteries (up to 10000) then fetch rates in a single batch query
  const rawQuery: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key !== "type") {
      rawQuery[key] = value;
    }
  }

  const validation = batteryListQuerySchema.safeParse(rawQuery);
  const query = validation.success
    ? { ...validation.data, page: 1, limit: 10000 }
    : { page: 1, limit: 10000, sort: "model_name" as const, order: "asc" as const };

  const { batteries } = await getBatteries(db, visibility, query);

  // Batch fetch all discharge rates in 1 query (was N+1 per battery)
  const batteryIds = batteries.map((b) => b.id);
  const allRates = await getBatchDischargeRates(db, visibility, batteryIds);

  const lines: string[] = [DISCHARGE_CSV_HEADERS.join(",")];
  for (const b of batteries) {
    const rates = allRates.get(b.id) ?? {};
    for (const [voltage, durations] of Object.entries(rates)) {
      for (const [duration, amps] of Object.entries(durations)) {
        lines.push(
          buildCsvLine([b.model_name, voltage, duration, amps]),
        );
      }
    }
  }

  return csvResponse(
    lines.join("\n") + "\n",
    `ebatt-discharge-rates-${dateStr}.csv`,
  );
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
