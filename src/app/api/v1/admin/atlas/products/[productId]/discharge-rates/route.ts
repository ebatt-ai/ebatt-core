/**
 * GET/PUT /api/v1/admin/atlas/products/[productId]/discharge-rates
 * (EBATT-316 Sprint 3). Super_admin reviewer entry for one Atlas product's
 * discharge-rate table. GET returns the stored rows (ordered by
 * end_voltage_vpc, duration_minutes); PUT validates + replaces the whole set.
 *
 * Check order mirrors the Sprint-2 curation-route donor: 503 no DB -> 401 unauth
 * -> 403 not super_admin -> Zod 400 (PUT) -> dup-tuple 400 (PUT) -> 404 unknown
 * productId -> synthesis 400 -> monotonicity 400 -> chemistry-EODV 400 -> 200.
 * The first two 400s run BEFORE the 404; the checkCuratedRates gates run AFTER
 * it (they need the product row) and enforce on this curated path what the CSV
 * importer enforces via ENFORCING_DISCHARGE_RULE_IDS: DR-SYN-001 and the EODV
 * policy (EBATT-408 Sprint 6), plus DR-MON-001/DR-MON-002 (EBATT-491 Sprint 2).
 * All three are one non-null return from checkCuratedRates, handled in one place
 * below — this route needed no change to gain the third.
 *
 * The dup-tuple 400 is load-bearing: replaceProductDischargeRates' db.batch would
 * otherwise hit the composite PK (atlas_product_id, end_voltage_vpc,
 * duration_minutes) on the 2nd INSERT and surface a generic 500, not the required
 * 400 (curation-queries.ts:176 delegates dedup to this caller). amps is NOT in the
 * PK, so the dedup key excludes it. No rate limiting — matches sibling atlas admin
 * routes (cheap super_admin-only D1 writes; spec §2).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  productDischargeRatesPutSchema,
  type ProductDischargeRate,
} from "@/lib/atlas/curation-schemas";
import {
  getAtlasProduct,
  getProductDischargeRates,
  replaceProductDischargeRates,
} from "@/lib/atlas/curation-queries";
import { checkCuratedRates } from "@/lib/atlas/curated-rate-guards";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

type AuthOutcome =
  | { ok: true; userId: string; db: D1Database }
  | { ok: false; response: Response };

/**
 * Shared 503/401/403 preamble so each handler stays under the 50-line gate.
 * On success carries the caller's userId (entered_by attribution) and the DB.
 * Duplicated from the Sprint-2 curation route by design — every sibling atlas
 * admin route inlines this chain; no shared helper exists.
 */
async function authorizeSuperAdmin(
  request: NextRequest,
  requestId: string,
): Promise<AuthOutcome> {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
    ?.env as Env;
  if (!env?.DB) {
    return {
      ok: false,
      response: apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      }),
    };
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return {
      ok: false,
      response: apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      }),
    };
  }
  const authz = requirePlatformRole(auth.context, "super_admin");
  if (!authz.authorized) {
    return {
      ok: false,
      response: apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      }),
    };
  }
  return { ok: true, userId: auth.context.userId, db: env.DB };
}

/**
 * True when two rates share (end_voltage_vpc, duration_minutes) — a composite-PK
 * conflict the DB batch would surface as a 500. amps is excluded from the key
 * (not part of the PK): same voltage+duration with different amps is still a
 * conflict and must be rejected. The number is stringified as-is (no rounding).
 */
function hasDuplicateRateTuples(rates: ProductDischargeRate[]): boolean {
  const seen = new Set<string>();
  for (const r of rates) {
    seen.add(`${r.end_voltage_vpc}|${r.duration_minutes}`);
  }
  return seen.size < rates.length;
}

type RatesOrError =
  | { rates: ProductDischargeRate[] }
  | { response: Response };

/**
 * PUT body gate: Zod validation (schema handles >200 rows / non-positive values)
 * then the route-level duplicate-tuple guard. Returns the validated rates, or a
 * 400 Response — both 400s here, never the DB batch's 500.
 */
function parseAndValidateRates(body: unknown, requestId: string): RatesOrError {
  const parsed = productDischargeRatesPutSchema.safeParse(body);
  if (!parsed.success) {
    return {
      response: apiError("validation_error", "Invalid discharge rates", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      }),
    };
  }
  if (hasDuplicateRateTuples(parsed.data.rates)) {
    return {
      response: apiError(
        "validation_error",
        "Duplicate discharge-rate rows (end_voltage_vpc, duration_minutes must be unique)",
        { requestId },
      ),
    };
  }
  return { rates: parsed.data.rates };
}

/** Read the persisted rate set and wrap it in the standard success envelope. */
async function respondWithRates(
  db: D1Database,
  productId: string,
  requestId: string,
  startTime: number,
): Promise<Response> {
  const rates = await getProductDischargeRates(db, productId);
  const responseTimeMs = Math.round(performance.now() - startTime);
  return apiSuccess(
    { rates },
    { standard: "EBATT-316", requestId, responseTimeMs },
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ productId: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const authz = await authorizeSuperAdmin(request, requestId);
    if (!authz.ok) return authz.response;

    const { productId } = await params;
    const product = await getAtlasProduct(authz.db, productId);
    if (!product) {
      return apiError("validation_error", "Product not found", {
        status: 404,
        requestId,
      });
    }
    return await respondWithRates(authz.db, productId, requestId, startTime);
  } catch (error) {
    return dischargeRatesError(requestId, error);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ productId: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const authz = await authorizeSuperAdmin(request, requestId);
    if (!authz.ok) return authz.response;

    // Both 400s (Zod + dup-tuple) run BEFORE the 404 lookup (donor ordering) —
    // an invalid or self-conflicting payload is a 400 regardless of existence.
    const validated = parseAndValidateRates(
      await request.json().catch(() => ({})),
      requestId,
    );
    if ("response" in validated) return validated.response;

    const { productId } = await params;
    const product = await getAtlasProduct(authz.db, productId);
    if (!product) {
      return apiError("validation_error", "Product not found", {
        status: 404,
        requestId,
      });
    }

    // EBATT-408 Sprint 6 / EBATT-491 Sprint 2 — all three guards run AFTER the
    // 404: they need the product row (the monotonicity guard interpolates its
    // model_number into the rule message).
    const rejection = await checkCuratedRates(
      authz.db,
      productId,
      product,
      validated.rates,
    );
    if (rejection) {
      return apiError("validation_error", rejection, { requestId });
    }

    await replaceProductDischargeRates(
      authz.db,
      productId,
      validated.rates,
      authz.userId,
    );
    return await respondWithRates(authz.db, productId, requestId, startTime);
  } catch (error) {
    return dischargeRatesError(requestId, error);
  }
}

/** Structured error log + generic 500 (donor idiom). */
function dischargeRatesError(requestId: string, error: unknown): Response {
  console.error(
    JSON.stringify({
      event: "admin_atlas_product_discharge_rates_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  return apiError("internal_error", "An unexpected error occurred", {
    requestId,
  });
}
