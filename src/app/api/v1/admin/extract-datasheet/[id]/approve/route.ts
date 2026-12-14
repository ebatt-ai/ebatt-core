/**
 * POST /api/v1/admin/extract-datasheet/[id]/approve
 * Approve reviewed extraction data and import into D1 battery catalog.
 * Admin-only. Receives potentially corrected batteries + discharge rates.
 * EBATT-715 Sprint 4: the discharge table replace goes through replaceDischargeRates (one batch).
 * EBATT-764 (#833): DR-SYN-001 refusal (400) before any write; the extraction stays in 'review'.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { approveExtractionSchema } from "@/lib/import-export/extraction-schemas";
import { COMPARISON_READING_KEY_PREFIX } from "@/lib/import-export/extraction-run";
import {
  getExtractionById,
  updateExtractionStatus,
} from "@/lib/import-export/extraction-queries";
import {
  upsertBattery,
  getBatteryByModelName,
} from "@/lib/batteries/queries";
import {
  catalogueRateQualityRejection,
  replaceDischargeRates,
  syntheticSeriesRejection,
} from "@/lib/batteries/discharge-writer";
import { CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY } from "@/lib/batteries/catalogue-rate-quality";
import { resolveTenant } from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const env: Env = { DB: cfCtx?.DB, AI_CACHE: cfCtx?.AI_CACHE };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const { id: idParam } = await params;
    const extractionId = parseInt(idParam, 10);
    if (isNaN(extractionId) || extractionId <= 0) {
      return apiError("validation_error", "Invalid extraction ID", { requestId });
    }

    // Fetch extraction record
    const extraction = await getExtractionById(env.DB, extractionId);
    if (!extraction) {
      return apiError("validation_error", "Extraction not found", {
        status: 404,
        requestId,
      });
    }

    if (extraction.status !== "review") {
      return apiError(
        "validation_error",
        `Cannot approve extraction in '${extraction.status}' status. Must be in 'review' status.`,
        { requestId },
      );
    }

    if (extraction.r2_key.startsWith(COMPARISON_READING_KEY_PREFIX)) {
      return apiError(
        "validation_error",
        "This extraction is a machine reading of a stored evidence document, prepared for a comparison; it cannot be imported.",
        { status: 409, requestId },
      );
    }

    // Parse and validate request body
    const body = await request.json();
    const validation = approveExtractionSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: validation.error.issues },
      });
    }

    const { batteries, dischargeRates } = validation.data;
    const ratesByModel = new Map<string, typeof dischargeRates>();
    for (const rate of dischargeRates) {
      const existing = ratesByModel.get(rate.model_name) ?? [];
      existing.push(rate);
      ratesByModel.set(rate.model_name, existing);
    }

    const tenant = await resolveTenant(request, env);
    // #833: DR-SYN-001 before any write, so a refused curve leaves the catalogue unchanged and the
    // extraction in `review` (replaceDischargeRates refuses it too, but only after the battery upserts).
    // EBATT-994: the shared catalogue-rate predicate is checked here too. The submitted battery wins
    // over the stored row; an existing battery absent from the body costs one tenant-scoped SELECT.
    const submitted = new Map(batteries.map((b) => [b.model_name, b]));
    for (const [modelName, rates] of ratesByModel) {
      const rejection = syntheticSeriesRejection(rates);
      if (rejection) {
        return apiError("validation_error", `Battery '${modelName}': ${rejection}`, { status: 400, requestId });
      }
      const fromBody = submitted.get(modelName);
      const stored = fromBody
        ? null
        : await env.DB
            .prepare("SELECT chemistry, nominal_capacity_ah FROM batteries WHERE tenant_id = ? AND model_name = ?")
            .bind(tenant.id, modelName)
            .first<{ chemistry: string; nominal_capacity_ah: number }>();
      const chemistry = fromBody?.chemistry ?? stored?.chemistry;
      const capacityAh = fromBody?.nominal_capacity_ah ?? stored?.nominal_capacity_ah;
      if (chemistry !== undefined && capacityAh !== undefined) {
        const quality = catalogueRateQualityRejection(
          { model_name: modelName, chemistry, nominal_capacity_ah: capacityAh },
          rates,
        );
        if (quality) {
          return apiError("validation_error", quality, {
            status: 400,
            requestId,
            details: { code: CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY },
          });
        }
      }
    }

    let imported = 0;
    let updated = 0;
    let dischargeRatesImported = 0;
    const errors: Array<{ item: string; message: string }> = [];

    // Import batteries using existing upsert pipeline
    for (const bat of batteries) {
      try {
        const result = await upsertBattery(env.DB, {
          tenant_id: tenant.id,
          manufacturer_id: extraction.manufacturer_id,
          model_name: bat.model_name,
          product_range: bat.product_range,
          chemistry: bat.chemistry,
          nominal_voltage: bat.nominal_voltage,
          cell_count: bat.cell_count,
          nominal_capacity_ah: bat.nominal_capacity_ah,
          weight_kg: bat.weight_kg,
          length_mm: bat.length_mm,
          width_mm: bat.width_mm,
          height_mm: bat.height_mm,
          design_life_years: bat.design_life_years,
        });

        if (result.created) {
          imported++;
        } else {
          updated++;
        }

        // Set source_extraction_id on the battery
        const batteryRow = await getBatteryByModelName(env.DB, tenant.id, bat.model_name);
        if (batteryRow) {
          await env.DB
            .prepare(
              "UPDATE batteries SET source_extraction_id = ?, source_page_number = ? WHERE id = ?",
            )
            .bind(extractionId, bat.source_page ?? null, batteryRow.id)
            .run();
        }
      } catch (err) {
        errors.push({
          item: `battery:${bat.model_name}`,
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }

    // Import discharge rates (delete-and-replace per model)
    for (const [modelName, rates] of ratesByModel) {
      const batteryRow = await getBatteryByModelName(env.DB, tenant.id, modelName);
      if (!batteryRow) {
        errors.push({
          item: `discharge_rates:${modelName}`,
          message: `Battery '${modelName}' not found in database`,
        });
        continue;
      }

      try {
        await replaceDischargeRates(env.DB, batteryRow.id, rates);
        dischargeRatesImported += rates.length;
      } catch (err) {
        errors.push({
          item: `discharge_rates:${modelName}`,
          message: err instanceof Error ? err.message : "Unknown error",
        });
      }
    }

    // Update extraction status to approved
    await updateExtractionStatus(env.DB, extractionId, {
      status: "approved",
      batteries_extracted: imported + updated,
      discharge_rates_extracted: dischargeRatesImported,
      reviewed_by: auth.context.email,
      reviewed_at: Math.floor(Date.now() / 1000),
    });

    return apiSuccess(
      {
        extractionId,
        imported,
        updated,
        dischargeRatesImported,
        errors,
      },
      { standard: "EBATT-038", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "extraction_approve_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
