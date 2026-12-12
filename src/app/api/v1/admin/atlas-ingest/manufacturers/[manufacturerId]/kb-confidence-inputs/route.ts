/**
 * GET /api/v1/admin/atlas-ingest/manufacturers/{manufacturerId}/kb-confidence-inputs
 * (EBATT-239 Sprint 2)
 *
 * Shared-secret-authed read endpoint exposing one APPROVED manufacturer's KB
 * confidence inputs (reference projects, certificates, incidents, modal
 * chemistry, citations) from the EBATT-236 atlas_* tables. This is the precursor
 * that unblocks the HELD ATLAS-013 Sprint 1; the snake_case `result` payload and
 * the exact path are the load-bearing wire contract — do NOT rename keys or
 * change the path.
 *
 * Auth: plaintext X-Atlas-Ingest-Secret header compared (constant-time) against
 *       the existing ATLAS_INGEST_SECRET wrangler secret (EBATT-236). The read
 *       client sends the secret verbatim (spec §4); this is NOT the HMAC scheme
 *       the write path (atlas-ingest/route.ts) uses.
 * Flow: env (503 no DB / 503 no secret) → 401 on bad secret → Zod param (400)
 *       → queryKbConfidenceInputs (404 if null) → 200 apiSuccess.
 *
 * Env/requestId/envelope flow mirrors src/app/api/v1/admin/atlas-ingest/route.ts;
 * Next 15 async params mirror src/app/api/v1/admin/manufacturers/[id]/route.ts.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError } from "@/lib/api/response";
import { verifyAtlasSharedSecret } from "@/lib/api/atlas-shared-secret";
import { queryKbConfidenceInputs } from "@/lib/atlas/kb-confidence-inputs-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  /** Plaintext shared secret for the atlas read client. Set via `wrangler secret put` (EBATT-236). */
  ATLAS_INGEST_SECRET?: string;
}

const manufacturerIdSchema = z.string().min(1).max(128);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ manufacturerId: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // 1. Env access (mirror atlas-ingest/route.ts:47-48)
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env | undefined;
    if (!env?.DB) {
      console.error(
        JSON.stringify({ event: "atlas_kb_confidence_no_db", requestId }),
      );
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }
    if (!env.ATLAS_INGEST_SECRET) {
      // Configured-by-operator gap — log + 503, NOT 401 (401 would mislead the
      // caller into thinking their secret was wrong when it is missing on our side).
      console.error(
        JSON.stringify({ event: "atlas_kb_confidence_no_secret", requestId }),
      );
      return apiError("internal_error", "Service not configured", {
        status: 503,
        requestId,
      });
    }

    // 2. Shared-secret auth (Headers.get is case-insensitive)
    const provided = request.headers.get("x-atlas-ingest-secret");
    if (!(await verifyAtlasSharedSecret(provided, env.ATLAS_INGEST_SECRET))) {
      console.warn(
        JSON.stringify({ event: "atlas_kb_confidence_unauthorized", requestId }),
      );
      return apiError(
        "authentication_error",
        "Invalid or missing X-Atlas-Ingest-Secret",
        { status: 401, requestId },
      );
    }

    // 3. Next 15 async params + Zod validation
    const { manufacturerId } = await params;
    const parsed = manufacturerIdSchema.safeParse(manufacturerId);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid manufacturerId", {
        status: 400,
        requestId,
      });
    }

    // 4. Approved-only D1 read (hard block enforced inside the query)
    const result = await queryKbConfidenceInputs(env.DB, parsed.data);
    if (!result) {
      // apiError's union has no "not_found" member; explicit status:404 sets the code.
      return apiError(
        "validation_error",
        "Manufacturer not found or not approved",
        { status: 404, requestId },
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, {
      standard: "EBATT-239",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "atlas_kb_confidence_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
