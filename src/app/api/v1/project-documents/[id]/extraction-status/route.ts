/**
 * GET /api/v1/project-documents/[id]/extraction-status
 * Durable, per-attempt extraction status backed by the `doc_extractions` table
 * (EBATT-290). Reads the latest extraction row for an uploadId, user-scoped via
 * INNER JOIN project_document_uploads, independent of the (overwriteable)
 * project_document_uploads row that the legacy /status route reads.
 *
 * A cross-user or unknown uploadId yields zero rows -> 404 (indistinguishable by
 * design — the user-scope binding is the access control).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DocExtractionRow } from "@/lib/doc-register/extraction-bg";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const { id: uploadId } = await params;

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const db: D1Database | undefined = cfCtx?.DB;

    if (!db) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, { DB: db } as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Latest extraction row for this upload, user-scoped via the upload join.
    const row = await db
      .prepare(
        `SELECT e.id, e.upload_id, e.status, e.project_type, e.extracted_params,
                e.extraction_confidence, e.routed_to, e.error_message,
                e.created_at, e.updated_at
           FROM doc_extractions e
           INNER JOIN project_document_uploads u ON u.id = e.upload_id
          WHERE e.upload_id = ? AND u.user_id = ?
          ORDER BY e.created_at DESC
          LIMIT 1`,
      )
      .bind(uploadId, auth.context.userId)
      .first<DocExtractionRow>();

    if (!row) {
      return apiError("validation_error", "Extraction not found", {
        status: 404,
        requestId,
      });
    }

    // extracted_params is stored as a JSON string; return it parsed. Fall back
    // to the raw string if it is somehow not valid JSON.
    let extractedParams: unknown = null;
    if (row.extracted_params) {
      try {
        extractedParams = JSON.parse(row.extracted_params);
      } catch {
        extractedParams = row.extracted_params;
      }
    }

    return apiSuccess(
      {
        uploadId: row.upload_id,
        status: row.status,
        projectType: row.project_type ?? null,
        extractedParams,
        confidence: row.extraction_confidence ?? null,
        routedTo: row.routed_to ?? null,
        errorMessage: row.error_message ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      { standard: "EBATT-290", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "extraction_status_error",
      requestId,
      uploadId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
