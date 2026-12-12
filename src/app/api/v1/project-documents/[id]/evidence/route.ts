/**
 * POST /api/v1/project-documents/[id]/evidence
 * Read-only. { page, quote }: is `quote` on stored page `page`? (EBATT-925) { params }: the evidence map (EBATT-954).
 * 2xx { quote_verified: true }; 422 when the page is absent, has no text layer,
 * or the quote is not on it. Owner-scoped exactly like [id]/status.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getUploadById } from "@/lib/project-documents/queries";
import { getPageTexts } from "@/lib/project-documents/page-text/page-text-store";
import { checkQuoteOnPage, buildFieldEvidence } from "@/lib/project-documents/page-text/quote-locator";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

const MAX_PAGE = 10_000;
const MAX_QUOTE_BODY_CHARS = 2_000;
const MAX_PARAM_KEYS = 64;
// Extraction does not cap its strings; a four-part loadSummary is ~149 chars on T1.
const MAX_PARAM_STRING_CHARS = 2_000;

const QUOTE_BODY = z.object({
  page: z.number().int().min(1).max(MAX_PAGE),
  quote: z.string().trim().min(1).max(MAX_QUOTE_BODY_CHARS),
});

const PARAM_VALUE = z.union([
  z.string().max(MAX_PARAM_STRING_CHARS),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

const PARAMS_BODY = z.object({
  params: z
    .record(z.string(), PARAM_VALUE)
    .refine((params) => Object.keys(params).length <= MAX_PARAM_KEYS, {
      message: `params may hold at most ${MAX_PARAM_KEYS} keys`,
    }),
});

const BODY = z.union([QUOTE_BODY, PARAMS_BODY]);

export async function POST(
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
    const parsed = BODY.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return apiError(
        "validation_error",
        "Body must be { page, quote } or { params }",
        { requestId },
      );
    }

    const pages = await getPageTexts(db, uploadId);
    const body = parsed.data;
    if ("params" in body) {
      return apiSuccess(
        { uploadId, fields: buildFieldEvidence(body.params, pages) },
        { standard: "EBATT-954", requestId },
      );
    }
    const page = pages.find((candidate) => candidate.page === body.page);
    if (!page) {
      return apiError("validation_error", `Page ${body.page} is not stored for this document`, {
        status: 422,
        requestId,
        details: { quote_verified: false, reason: "page_not_found" },
      });
    }
    if (!page.hasTextLayer) {
      return apiError("validation_error", "The requested page has no text layer", {
        status: 422,
        requestId,
        details: { quote_verified: false, reason: "no_text_layer" },
      });
    }
    if (!checkQuoteOnPage(page.text, body.quote)) {
      return apiError("validation_error", "The quote was not found on that page", {
        status: 422,
        requestId,
        details: { quote_verified: false, reason: "quote_not_found" },
      });
    }
    return apiSuccess(
      { uploadId, page: page.page, quote_verified: true },
      { standard: "EBATT-925", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "document_evidence_check_error",
        requestId,
        uploadId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
