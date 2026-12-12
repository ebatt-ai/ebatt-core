/**
 * POST /api/v1/admin/atlas/review/[manufacturerId]/decision
 * Record a super_admin review decision for one Atlas manufacturer.
 *
 * Reject  -> append-only atlas_review_decisions row only (atlas_stage unchanged).
 * Approve -> drives the shipped atlas promote() core via promote-client
 *            (POST /admin/promote); eBatt D1 never writes atlas_stage directly
 *            (load-bearing contract, spec §2). Soft-blocked (409) when
 *            source_balance_satisfied=0 unless override is passed. If the promote
 *            call fails, returns 502 and records NO decision row.
 *
 * Deterministic check order mirrors the detail route exactly:
 * 503 no DB -> 401 unauth -> 403 not super_admin -> parse body ->
 * 404 unknown manufacturerId -> branch.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { reviewDecisionSchema } from "@/lib/atlas/review-schemas";
import {
  getManufacturerReviewDetail,
  insertReviewDecision,
} from "@/lib/atlas/review-queries";
import { promoteManufacturer } from "@/lib/atlas/promote-client";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  ATLAS_API_BASE_URL?: string;
  ATLAS_ADMIN_TOKEN?: string;
}

export async function POST(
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

    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const parsed = reviewDecisionSchema.safeParse(
      await request.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return apiError("validation_error", "Invalid decision", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const { manufacturerId } = await params;

    const detail = await getManufacturerReviewDetail(env.DB, manufacturerId);
    if (!detail) {
      return apiError("validation_error", "Manufacturer not found", {
        status: 404,
        requestId,
      });
    }

    if (parsed.data.decision === "reject") {
      await insertReviewDecision(env.DB, {
        manufacturerId,
        decision: "reject",
        reason: parsed.data.reason!,
        reviewerUserId: auth.context.userId,
        reviewerEmail: auth.context.email,
        sourceBalance: detail.source_balance_satisfied,
        composite: null,
      });
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess(
        { decision: "reject", manufacturerId },
        { standard: "EBATT-242", requestId, responseTimeMs },
      );
    }

    // approve: soft-block serving no-ops (source_balance=0) unless overridden.
    if (detail.source_balance_satisfied === 0 && !parsed.data.override) {
      return apiError(
        "validation_error",
        "source_balance_satisfied=0 — /query will refuse this manufacturer; pass override to force",
        { status: 409, requestId },
      );
    }

    const promote = await promoteManufacturer(env, {
      manufacturerId,
      name: detail.name,
    });
    if (!promote.ok) {
      return apiError("internal_error", `promote failed: ${promote.error}`, {
        status: 502,
        requestId,
      });
    }

    await insertReviewDecision(env.DB, {
      manufacturerId,
      decision: "approve",
      reason: parsed.data.reason ?? null,
      reviewerUserId: auth.context.userId,
      reviewerEmail: auth.context.email,
      sourceBalance: detail.source_balance_satisfied,
      composite: promote.composite ?? null,
    });

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { decision: "approve", manufacturerId, composite: promote.composite, pending: true },
      { standard: "EBATT-242", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_atlas_review_decision_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
