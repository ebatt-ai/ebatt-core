/**
 * PUT /api/v1/admin/atlas/manufacturers/[manufacturerId]/tier
 * Set or clear an approved manufacturer's operator-curated Atlas tier.
 * Requires super_admin. Writes the ebatt-owned atlas_manufacturer_curation
 * overlay (EBATT-241 Sprint 1) that atlas never clobbers.
 *
 * Deterministic check order: 503 no DB -> 401 unauth -> 403 not super_admin ->
 * 400 bad JSON / invalid tier (Zod before DB) -> 404 unknown or non-approved
 * manufacturer -> upsert -> 200.
 *
 * Mirrors the auth flow of src/app/api/v1/admin/users/[id]/role/route.ts.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { setManufacturerTier } from "@/lib/atlas/manufacturer-curation-queries";
import { setTierSchema } from "@/lib/admin/atlas-curation-schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ manufacturerId: string }> },
): Promise<Response> {
  const startTime = performance.now();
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

    // Only super_admin can curate manufacturer tiers
    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const { manufacturerId } = await params;

    // Parse and validate body (Zod before DB, so a bad tier is 400 not 404)
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", {
        status: 400,
        requestId,
      });
    }

    const parsed = setTierSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid tier", {
        status: 400,
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const { tier, rationale } = parsed.data;

    // Confirm the manufacturer exists and is approved before curating it.
    // The reader only surfaces approved manufacturers, so tiering a
    // non-approved one would be inert — reject it as 404.
    const manufacturer = await env.DB.prepare(
      "SELECT manufacturer_id FROM atlas_manufacturers WHERE manufacturer_id = ? AND atlas_stage = ?",
    )
      .bind(manufacturerId, "approved")
      .first<{ manufacturer_id: string }>();

    if (!manufacturer) {
      return apiError(
        "validation_error",
        "Manufacturer not found or not approved",
        { status: 404, requestId },
      );
    }

    await setManufacturerTier(env.DB, manufacturerId, tier, {
      setBy: auth.context.userId,
      rationale: rationale ?? null,
    });

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { manufacturer_id: manufacturerId, tier },
      { standard: "EBATT-015", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_set_manufacturer_tier_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
