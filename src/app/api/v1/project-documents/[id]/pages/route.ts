/**
 * GET /api/v1/project-documents/[id]/pages
 * Stored-page read (EBATT-925 W1-4 Sprint 3): returns the per-page text written
 * at upload intake and reports whether the text is available. Owner-scoped
 * exactly like [id]/status.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getUploadById } from "@/lib/project-documents/queries";
import { getPageTexts } from "@/lib/project-documents/page-text/page-text-store";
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
    if (upload.fileType !== "pdf") {
      return apiSuccess(
        { uploadId, fileType: upload.fileType, pageCount: 0, pages: [], intake: "not_applicable" },
        { standard: "EBATT-925", requestId },
      );
    }
    const pages = await getPageTexts(db, uploadId);
    return apiSuccess(
      {
        uploadId,
        fileType: upload.fileType,
        pageCount: pages.length,
        pages,
        intake: pages.length > 0 ? "complete" : "unavailable",
      },
      { standard: "EBATT-925", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "page_text_read_error",
        requestId,
        uploadId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
