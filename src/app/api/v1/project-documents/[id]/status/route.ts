/**
 * GET /api/v1/project-documents/[id]/status
 * Poll extraction status for an uploaded document.
 * Returns current status + extracted params when ready.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getUploadById } from "@/lib/project-documents/queries";
import {
  EXTRACTION_STALLED_CODE,
  isExtractionStalled,
} from "@/lib/project-documents/extraction-failure";
import type { D1Database } from "@/lib/cloudflare-types";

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

    const upload = await getUploadById(db, uploadId, auth.context.userId);
    if (!upload) {
      return apiError("validation_error", "Upload not found", {
        status: 404,
        requestId,
      });
    }

    // EBATT-927: `stalled` is derived per request from the row's age; the stored
    // status is unchanged and nothing is written.
    const stalled = isExtractionStalled(
      upload.status,
      upload.updatedAt,
      Date.now(),
    );

    return apiSuccess(
      {
        uploadId: upload.id,
        status: upload.status,
        stalled,
        stalledCode: stalled ? EXTRACTION_STALLED_CODE : null,
        filename: upload.filename,
        projectType: upload.projectType ?? null,
        confidence: upload.extractionConfidence ?? null,
        extractedParams: upload.extractedParams ?? null,
      },
      { standard: "EBATT-052", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "upload_status_error",
      requestId,
      uploadId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
