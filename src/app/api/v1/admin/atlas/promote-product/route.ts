/**
 * POST /api/v1/admin/atlas/promote-product (EBATT-317 Sprint 5 — FINAL).
 *
 * The one super_admin reviewer action that atomically writes a curated Atlas
 * product into the core catalog — a pure integration point over four shipped dark
 * modules (Sprints 1-4). It loads the product + curation overlay + certs, runs
 * `evaluatePromotionGates`, mirrors the selected documents into R2, executes the
 * ONE atomic D1 batch, best-effort flips the manufacturer stage, bumps the KV
 * `catalog_version` so battery-tool caches die immediately, and returns a summary.
 *
 * Check order (SPEC §4): 503 no DB/bucket -> 401 -> 403 super_admin -> 429 (10/hr)
 * -> Zod 400 -> 404 unknown product -> DR-SYN-001 409 -> gates 409 -> mirror 422 (writes NOTHING) ->
 * batch -> best-effort flip -> bump -> 200. Tenant is PINNED to DEFAULT_TENANT_ID.
 * The atlas TEXT `manufacturer_id` and the core numeric one from `upsertManufacturer`
 * are kept strictly distinct. The auth preamble / rate limit / Zod schema live in
 * `promote-product-auth.ts` (300-line file-gate split).
 *
 * PERFORMANCE: the ONLY admin route exempt from the <100ms SLO (SPEC §7) — it
 * serially fetches up to 20 documents at up to 10s each before the D1 batch.
 */
import { NextRequest } from "next/server";
import { apiSuccess, apiError } from "@/lib/api/response";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { getCuration, getProductDischargeRates } from "@/lib/atlas/curation-queries";
import {
  getAtlasProductForPromotion,
  getExistingCatalogBattery,
  getManufacturerForPromotion,
  getProductPromotionCerts,
  type AtlasPromotionManufacturer,
  type AtlasPromotionProduct,
  type ExistingCatalogBattery,
} from "@/lib/atlas/promotion-product-queries";
import { deriveReadiness, type ProductReadiness } from "@/lib/atlas/promotion-readiness";
import { evaluatePromotionGates } from "@/lib/atlas/promotion-gates";
import { mirrorDocuments } from "@/lib/atlas/document-mirror";
import { executePromotionBatch } from "@/lib/atlas/promotion-writer";
import { updatePromotionStageFlipResult } from "@/lib/atlas/promotion-queries";
import {
  buildMirrorCandidates,
  buildPromotionInput,
  toBatteryDocumentRows,
} from "@/lib/atlas/promotion-candidates";
import {
  authorizeSuperAdmin,
  checkPromoteRateLimit,
  promoteProductSchema,
  type AuthContext,
  type PromoteRequest,
} from "@/lib/atlas/promote-product-auth";
import { upsertManufacturer } from "@/lib/batteries/queries";
import { catalogueRateQualityRejection, syntheticSeriesRejection } from "@/lib/batteries/discharge-writer";
import { CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY } from "@/lib/batteries/catalogue-rate-quality";
import { promoteManufacturer, type PromoteEnv } from "@/lib/atlas/promote-client";
import { bumpCatalogVersion } from "@/lib/ai/cache";
import type { CurationRow } from "@/lib/atlas/curation-schemas";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const authz = await authorizeSuperAdmin(request, requestId);
    if (!authz.ok) return authz.response;

    if (!checkPromoteRateLimit(authz.userId)) {
      return apiError("rate_limit_exceeded", "Promotion rate limit: 10 per hour", { requestId });
    }

    const parsed = promoteProductSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid promotion request", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const product = await getAtlasProductForPromotion(authz.env.DB, parsed.data.atlasProductId);
    if (!product) {
      return apiError("validation_error", "Product not found", { status: 404, requestId });
    }

    return await promote(authz, parsed.data, product, requestId, startTime);
  } catch (error) {
    return promoteError(requestId, error);
  }
}

interface PromotionData {
  input: PromoteRequest;
  product: AtlasPromotionProduct;
  manufacturer: AtlasPromotionManufacturer;
  manufacturerId: number; // core numeric
  curation: CurationRow | null;
  rates: Awaited<ReturnType<typeof getProductDischargeRates>>;
  readiness: ProductReadiness;
  existing: ExistingCatalogBattery | null;
}

/** Load manufacturer/curation/rates, resolve the core manufacturer, detect an
 *  existing catalog row, then run the gates (409) before any write. */
async function promote(
  ctx: AuthContext,
  input: PromoteRequest,
  product: AtlasPromotionProduct,
  requestId: string,
  startTime: number,
): Promise<Response> {
  const db = ctx.env.DB;
  const manufacturer = await getManufacturerForPromotion(db, product.manufacturer_id);
  if (!manufacturer) {
    return apiError("validation_error", "Manufacturer not found", { status: 404, requestId });
  }
  const curation = await getCuration(db, input.atlasProductId);
  const rates = await getProductDischargeRates(db, input.atlasProductId);
  const refusal = syntheticSeriesRefusal(rates, requestId);
  if (refusal) return refusal;
  const readiness = deriveReadiness(product, curation, rates);
  const qualityRefusal = catalogueRateQualityRefusal(product, curation, readiness, rates, requestId);
  if (qualityRefusal) return qualityRefusal;
  const manufacturerId = await upsertManufacturer(db, {
    tenant_id: DEFAULT_TENANT_ID,
    name: manufacturer.name,
    country: manufacturer.country ?? undefined,
    website_url: manufacturer.web_url ?? undefined,
  });
  const existing = await getExistingCatalogBattery(db, manufacturerId, product.model_number);
  const gate = evaluatePromotionGates({
    readiness,
    existingBatteryId: existing?.id ?? null,
    overwriteExisting: input.overwriteExisting,
    manufacturerStage: manufacturer.atlas_stage,
    sourceBalanceSatisfied: manufacturer.source_balance_satisfied,
    overrideSourceBalance: input.overrideSourceBalance,
  });
  if (!gate.ok) {
    return apiError("validation_error", gate.message, {
      status: 409,
      requestId,
      details: {
        code: gate.code,
        ...(gate.missing_fields ? { missing_fields: gate.missing_fields } : {}),
      },
    });
  }
  return mirrorAndWrite(
    ctx,
    { input, product, manufacturer, manufacturerId, curation, rates, readiness, existing },
    requestId,
    startTime,
  );
}

/** #833: KB pre-fill rows (kb-writer.ts) reach atlas_product_discharge_rates without DR-SYN-001,
 *  and getProductDischargeRates reads every row. A C/t series refuses promotion (409) before the
 *  first write. The code is route-level, not a GateResult code. */
function syntheticSeriesRefusal(
  rates: PromotionData["rates"],
  requestId: string,
): Response | null {
  const synthetic = syntheticSeriesRejection(rates);
  if (!synthetic) return null;
  return apiError("validation_error", synthetic, {
    status: 409,
    requestId,
    details: { code: "discharge_series_synthetic" },
  });
}

/** EBATT-994: a curated curve implying >1.2x the promoted capacity is refused (409) before the
 *  manufacturer upsert, the R2 mirror and the batch. The values are the ones `buildPromotionInput`
 *  writes; the guard is route-level because the promotion writer is pure statement assembly. */
function catalogueRateQualityRefusal(
  product: AtlasPromotionProduct,
  curation: CurationRow | null,
  readiness: ProductReadiness,
  rates: PromotionData["rates"],
  requestId: string,
): Response | null {
  const capacityAh = curation?.corrected_capacity_ah ?? product.capacity_ah;
  if (readiness.chemistry_mapped === null || typeof capacityAh !== "number") return null;
  const quality = catalogueRateQualityRejection(
    {
      model_name: product.model_number,
      chemistry: readiness.chemistry_mapped,
      nominal_capacity_ah: capacityAh,
    },
    rates,
  );
  if (!quality) return null;
  return apiError("validation_error", quality, {
    status: 409,
    requestId,
    details: { code: CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY },
  });
}

/** Build candidates (400), mirror (422 writes nothing), then the atomic batch,
 *  best-effort flip, version bump, and the 200 summary. */
async function mirrorAndWrite(
  ctx: AuthContext,
  data: PromotionData,
  requestId: string,
  startTime: number,
): Promise<Response> {
  const db = ctx.env.DB;
  const { input, product, manufacturer, manufacturerId, curation, rates, existing } = data;
  const certs = await getProductPromotionCerts(db, manufacturer.manufacturer_id, input.atlasProductId);
  const built = buildMirrorCandidates(product, certs, input.documents);
  if ("badRequest" in built) {
    return apiError("validation_error", built.badRequest, { status: 400, requestId });
  }
  const { ok, failed } = await mirrorDocuments(ctx.env.DATASHEET_STORAGE, built.candidates);
  if (failed.length > 0) {
    return apiError("validation_error", "One or more documents failed to mirror", {
      status: 422,
      requestId,
      details: { failed: failed.map((f) => ({ ref: f.candidate.ref, error: f.error })) },
    });
  }
  const promotionId = crypto.randomUUID();
  const provisional = manufacturer.atlas_stage === "approved" ? "already_approved" : "pending";
  const writeInput = buildPromotionInput({
    product,
    curation,
    readiness: data.readiness,
    dischargeRates: rates,
    documentRows: toBatteryDocumentRows(ok, { manufacturerId, tenantId: DEFAULT_TENANT_ID }),
    mirrored: ok,
    existing,
    manufacturerId,
    atlasManufacturerId: manufacturer.manufacturer_id,
    atlasProductId: input.atlasProductId,
    tenantId: DEFAULT_TENANT_ID,
    notes: input.notes ?? null,
    promotedBy: ctx.userId,
    promotedByEmail: ctx.email,
    promotedAt: new Date().toISOString(),
    promotionId,
    stageFlipResult: provisional,
  });
  const { batteryId } = await executePromotionBatch(db, writeInput);
  const stageFlipResult = await resolveStageFlip(ctx.env, manufacturer, promotionId, provisional, db);
  await bumpCatalogVersion(ctx.env.AI_CACHE);
  const responseTimeMs = Math.round(performance.now() - startTime);
  return apiSuccess(
    {
      batteryId,
      dischargeRowsCopied: writeInput.promotion.discharge_rows_copied,
      documentsMirrored: writeInput.promotion.documents_mirrored,
      documentsLinked: writeInput.promotion.documents_linked,
      stageFlipResult,
      overwrote: existing !== null,
    },
    { standard: "EBATT-317", requestId, responseTimeMs },
  );
}

/** Best-effort manufacturer stage flip AFTER a successful batch (§3.D PRIMARY).
 *  Never throws, never rolls back the catalog; records the final result. */
async function resolveStageFlip(
  env: PromoteEnv,
  manufacturer: AtlasPromotionManufacturer,
  promotionId: string,
  provisional: string,
  db: D1Database,
): Promise<string> {
  if (provisional === "already_approved") return "already_approved";
  const res = await promoteManufacturer(env, {
    manufacturerId: manufacturer.manufacturer_id,
    name: manufacturer.name,
  });
  const result =
    res.ok && res.flipped ? "flipped" : `failed: ${res.ok ? "not flipped" : res.error}`;
  await updatePromotionStageFlipResult(db, promotionId, result);
  return result;
}

/** Structured error log + generic 500 (curation-route idiom). */
function promoteError(requestId: string, error: unknown): Response {
  console.error(
    JSON.stringify({
      event: "admin_atlas_promote_product_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  return apiError("internal_error", "An unexpected error occurred", { requestId });
}
