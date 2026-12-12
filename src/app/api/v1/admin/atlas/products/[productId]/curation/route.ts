/**
 * GET/PUT /api/v1/admin/atlas/products/[productId]/curation (EBATT-316 Sprint 2).
 * Super_admin reviewer overlay for one Atlas product's promotable spec set. GET
 * returns the stored curation (or null) + recomputed readiness; PUT validates
 * curationUpsertSchema, upserts, then re-reads the merged view + readiness.
 *
 * Check order mirrors the decision-route donor: 503 no DB -> 401 unauth -> 403
 * not super_admin -> Zod 400 (PUT only) -> 404 unknown productId -> 200. Zod runs
 * BEFORE the 404 lookup on PUT. No rate limiting — matches sibling atlas admin
 * routes (cheap super_admin-only D1 writes; spec §2).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { curationUpsertSchema } from "@/lib/atlas/curation-schemas";
import {
  getAtlasProduct,
  getCuration,
  getProductDischargeRates,
  upsertCuration,
} from "@/lib/atlas/curation-queries";
import { deriveReadiness } from "@/lib/atlas/promotion-readiness";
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
 * On success carries the caller's userId (curation audit attribution) and the DB.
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

    const curation = await getCuration(authz.db, productId);
    const rates = await getProductDischargeRates(authz.db, productId);
    const readiness = deriveReadiness(product, curation, rates);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { curation, readiness },
      { standard: "EBATT-316", requestId, responseTimeMs },
    );
  } catch (error) {
    return curationError(requestId, error);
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

    // Zod BEFORE the 404 lookup (donor ordering) — a malformed body is a 400
    // regardless of whether the product exists.
    const parsed = curationUpsertSchema.safeParse(
      await request.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return apiError("validation_error", "Invalid curation", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const { productId } = await params;
    const product = await getAtlasProduct(authz.db, productId);
    if (!product) {
      return apiError("validation_error", "Product not found", {
        status: 404,
        requestId,
      });
    }

    await upsertCuration(authz.db, productId, parsed.data, authz.userId);

    const curation = await getCuration(authz.db, productId);
    const rates = await getProductDischargeRates(authz.db, productId);
    const readiness = deriveReadiness(product, curation, rates);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { curation, readiness },
      { standard: "EBATT-316", requestId, responseTimeMs },
    );
  } catch (error) {
    return curationError(requestId, error);
  }
}

/** Structured error log + generic 500 (donor idiom). */
function curationError(requestId: string, error: unknown): Response {
  console.error(
    JSON.stringify({
      event: "admin_atlas_product_curation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  return apiError("internal_error", "An unexpected error occurred", {
    requestId,
  });
}
