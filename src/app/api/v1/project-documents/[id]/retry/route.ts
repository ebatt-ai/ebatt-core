/**
 * POST /api/v1/project-documents/[id]/retry
 * Re-run extraction on a previously failed/pending document.
 * Auth-gated, user-scoped, rate-limited (3 retries/hour/user).
 * BUG-FIX-11 Phase 2.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getUploadById,
  updateUploadStatus,
} from "@/lib/project-documents/queries";
import {
  extractProjectParameters,
  isExtractionError,
  isDatasheetRouting,
} from "@/lib/project-documents/extraction-engine";
import {
  EXTRACTION_STALL_MS,
  failureSentence,
  isExtractionStalled,
} from "@/lib/project-documents/extraction-failure";
import { orgScope } from "@/lib/data/project-scope";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
}

/** In-memory rate limiter: 3 retries per hour per user. */
const retryRateMap = new Map<
  string,
  { count: number; windowStart: number }
>();
const RETRY_RATE_LIMIT = 3;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

function checkRetryRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = retryRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    retryRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RETRY_RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env;
    const env: Env = { DB: cfCtx?.DB, PROJECT_DOCS: cfCtx?.PROJECT_DOCS };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Auth check
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Rate limit
    if (!checkRetryRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        `Retry rate limit: ${RETRY_RATE_LIMIT} per hour`,
        { requestId },
      );
    }

    const { id: uploadId } = await params;

    // Fetch document — user-scoped
    const doc = await getUploadById(env.DB, uploadId, auth.context.userId);
    if (!doc) {
      return apiError("validation_error", "Document not found or access denied", {
        status: 404,
        requestId,
      });
    }

    // EBATT-927: only error/pending rows, or an extracting row the status route
    // reports as stalled, are retryable.
    const stalled = isExtractionStalled(
      doc.status,
      doc.updatedAt,
      Date.now(),
    );
    if (doc.status !== "error" && doc.status !== "pending" && !stalled) {
      return apiError(
        "validation_error",
        `Cannot retry document with status '${doc.status}'. Only 'error', 'pending' or a stalled 'extracting' document can be retried.`,
        { status: 409, requestId },
      );
    }

    // Read file from R2
    if (!env.PROJECT_DOCS) {
      return apiError("internal_error", "Document storage unavailable", {
        status: 503,
        requestId,
      });
    }

    const r2Object = await env.PROJECT_DOCS.get(doc.r2Key);
    if (!r2Object) {
      return apiError(
        "validation_error",
        "Original file not found in storage. Please re-upload the document.",
        { status: 404, requestId },
      );
    }

    const fileBuffer = await r2Object.arrayBuffer();

    // EBATT-927: claim the retry atomically. error/pending retries are unchanged;
    // a stalled 'extracting' row is accepted. A second retry sees a fresh
    // 'extracting' row and changes 0 rows, so two retries cannot both start.
    const cutoff = Math.floor((Date.now() - EXTRACTION_STALL_MS) / 1000);
    // The user-scoped creator clause from the org-scope kernel: `user_id = ?`.
    const claimScope = orgScope(
      "project_document_uploads",
      auth.context.userId,
    );
    const claim = await env.DB.prepare(
      `UPDATE project_document_uploads
          SET status = 'extracting', updated_at = unixepoch()
        WHERE id = ? AND ${claimScope.orgSql}
          AND (status IN ('error', 'pending')
               OR (status = 'extracting' AND updated_at <= ?))`,
    )
      .bind(uploadId, ...claimScope.orgParams, cutoff)
      .run();

    if ((claim.meta?.changes ?? 0) === 0) {
      return apiError(
        "validation_error",
        `Cannot retry document with status '${doc.status}'. Only 'error', 'pending' or a stalled 'extracting' document can be retried.`,
        { status: 409, requestId },
      );
    }

    // Get API key
    const apiKey =
      process.env.ANTHROPIC_API_KEY ?? cfCtx?.ANTHROPIC_API_KEY;

    if (!apiKey) {
      // EBATT-927: the retry was accepted, so with no model key it settles as a
      // coded error instead of leaving the row 'extracting' (the preview binds
      // no key, §8.A). Returning 503 here would recreate the stuck state.
      await updateUploadStatus(env.DB, uploadId, {
        status: "error",
        extractedParams: JSON.stringify({
          code: "provider_auth",
          phase: "extraction",
        }),
      });
      return apiSuccess(
        {
          uploadId,
          filename: doc.filename,
          status: "error" as const,
          retried: true,
          failurePhase: "extraction" as const,
          failureCode: "provider_auth" as const,
          extractionError: failureSentence("provider_auth"),
        },
        { standard: "BUG-FIX-11", requestId },
      );
    }

    // Re-run extraction
    const result = await extractProjectParameters(
      apiKey,
      fileBuffer,
      doc.fileType,
    );

    if (isExtractionError(result)) {
      await updateUploadStatus(env.DB, uploadId, {
        status: "error",
        extractedParams: JSON.stringify({
          error: result.message,
          phase: result.phase,
        }),
      });

      return apiSuccess(
        {
          uploadId,
          filename: doc.filename,
          status: "error" as const,
          retried: true,
          extractionError: result.message,
          failurePhase: result.phase,
        },
        { standard: "BUG-FIX-11", requestId },
      );
    }

    // Datasheet detected — retry does not support battery extraction routing
    if (isDatasheetRouting(result)) {
      await updateUploadStatus(env.DB, uploadId, {
        status: "error",
        extractedParams: JSON.stringify({
          error: 'Document detected as datasheet — re-upload to trigger battery extraction',
          _routedTo: 'battery',
        }),
      });
      return apiSuccess(
        {
          uploadId,
          filename: doc.filename,
          status: "error" as const,
          retried: true,
          extractionError: 'Document detected as datasheet — re-upload to trigger battery extraction',
          routedTo: 'battery_extraction',
        },
        { standard: "BUG-FIX-11", requestId },
      );
    }

    // Extraction succeeded
    await updateUploadStatus(env.DB, uploadId, {
      status: "review",
      projectType: result.projectType,
      extractedParams: JSON.stringify(result.params),
      extractionConfidence: result.confidence,
    });

    return apiSuccess(
      {
        uploadId,
        filename: doc.filename,
        status: "review" as const,
        retried: true,
        projectType: result.projectType,
        confidence: result.confidence,
        extractedParams: result.params,
        gaps: result.gaps,
        warnings: result.warnings,
      },
      { standard: "BUG-FIX-11", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_document_retry_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
