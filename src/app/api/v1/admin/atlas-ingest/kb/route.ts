/**
 * POST /api/v1/admin/atlas-ingest/kb (EBATT-236 Sprint 4)
 *
 * HMAC-authenticated webhook receiver for Atlas knowledge-base dumps. Sibling of
 * /api/v1/admin/atlas-ingest (EBATT-235, the battery-catalog receiver) — it
 * reuses the SAME HMAC primitives and the SAME shared secret so Atlas signs
 * both with one credential.
 *
 * Auth: x-atlas-signature (HMAC-SHA256 hex over `${ts}\n${rawBody}`) +
 *       x-atlas-timestamp (unix seconds, ±5min skew). No session auth.
 * Body: JSON matching kbIngestDumpSchema (§4b evidence/confidence rows).
 * Writes: insertKbDump() INSERTs OR REPLACEs into the 10 atlas_* tables in FK
 *         order, plus (EBATT-492) a guarded pre-fill branch into an eleventh,
 *         atlas_product_discharge_rates, which refuses any product that already
 *         holds a reviewer-entered row.
 * Response: { run_id, inserted: { <table>: <count>, … } }.
 */
import { NextRequest } from "next/server";
import { apiSuccess, apiError } from "@/lib/api/response";
import { verifyAtlasIngestSignature } from "@/lib/api/hmac-webhook";
import { kbIngestDumpSchema } from "@/lib/atlas/kb-ingest-schema";
import { insertKbDump } from "@/lib/atlas/kb-writer";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  /** HMAC shared secret for atlas-agent → ebatt webhook. Reused from EBATT-235. */
  ATLAS_INGEST_SECRET?: string;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB — matches atlas-ingest/route.ts

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // 1. Env access (mirror atlas-ingest/route.ts:47)
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env | undefined;
    if (!env?.DB) {
      console.error(
        JSON.stringify({ event: "atlas_ingest_kb_no_db", requestId }),
      );
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }
    if (!env.ATLAS_INGEST_SECRET) {
      // Configured-by-operator gap — log + 503, NOT 401 (401 would mislead the
      // caller into thinking their signature was wrong when the secret is
      // missing on our side).
      console.error(
        JSON.stringify({ event: "atlas_ingest_kb_no_secret", requestId }),
      );
      return apiError("internal_error", "Service not configured", {
        status: 503,
        requestId,
      });
    }

    // 2. Read raw body ONCE. Signature verification needs exact bytes.
    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return apiError(
        "validation_error",
        `Body exceeds maximum size of ${MAX_BODY_BYTES / (1024 * 1024)}MB`,
        { status: 413, requestId },
      );
    }

    // 3. HMAC verification
    const sigHex = request.headers.get("x-atlas-signature");
    const tsSec = request.headers.get("x-atlas-timestamp");
    const verifyResult = await verifyAtlasIngestSignature(
      rawBody,
      sigHex,
      tsSec,
      env.ATLAS_INGEST_SECRET,
    );
    if (!verifyResult.valid) {
      console.warn(
        JSON.stringify({
          event: "atlas_ingest_kb_unauthorized",
          requestId,
          reason: verifyResult.reason,
        }),
      );
      return apiError(
        "authentication_error",
        `Signature verification failed: ${verifyResult.reason}`,
        { status: 401, requestId, details: { reason: verifyResult.reason } },
      );
    }

    // 4. JSON parse (post-verify so unauthenticated payloads never reach JSON.parse)
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return apiError("validation_error", "Request body is not valid JSON", {
        requestId,
      });
    }

    // 5. Zod schema validation
    const validation = kbIngestDumpSchema.safeParse(parsedJson);
    if (!validation.success) {
      const issues = validation.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      }));
      console.warn(
        JSON.stringify({
          event: "atlas_ingest_kb_schema_invalid",
          requestId,
          issueCount: issues.length,
          firstIssue: issues[0],
        }),
      );
      return apiError("validation_error", "KB dump failed schema validation", {
        requestId,
        details: { issues },
      });
    }
    const dump = validation.data;

    console.log(
      JSON.stringify({
        event: "atlas_ingest_kb_accepted",
        requestId,
        run_id: dump.run_id,
        citations: dump.citations.length,
        evidence_chunks: dump.evidence_chunks.length,
        manufacturers: dump.manufacturers.length,
        products: dump.products.length,
        certificates: dump.certificates.length,
        reference_projects: dump.reference_projects.length,
        incidents: dump.incidents.length,
        confidence_scores: dump.confidence_scores.length,
        audit_log: dump.audit_log.length,
        // EBATT-492 — the PAYLOAD's product count, which is correct here: this line
        // records what ARRIVED. The KbInsertResult field of the same name is the
        // number of rows actually WRITTEN and must never be a length (#949).
        product_discharge_rates: dump.product_discharge_rates.length,
      }),
    );

    // 6. Persist in FK order
    const inserted = await insertKbDump(env.DB, dump);

    const responseTimeMs = Math.round(performance.now() - startTime);

    console.log(
      JSON.stringify({
        event: "atlas_ingest_kb_completed",
        requestId,
        run_id: dump.run_id,
        inserted,
        responseTimeMs,
      }),
    );

    // 7. Response — spec §4.4: { run_id, inserted }
    return apiSuccess(
      { run_id: dump.run_id, inserted },
      { standard: "EBATT-236", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "atlas_ingest_kb_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
