/**
 * POST /api/v1/manufacturer/rfqs/[id]/documents — vendor supporting-document upload
 * (EBATT-334 Sprint 2).
 *
 * The first production caller of the Sprint-1 filing primitive `fileVendorDocument`.
 * A targeted vendor (sales_rep/admin, NOT viewer) uploads one supporting document
 * against an RFQ they were matched to; the route authenticates, confirms the
 * vendor→RFQ match (`getManufacturerRfqById` JOIN — null == not matched → 404),
 * validates the multipart file, and files it into the BUYER's project doc-register
 * as an `originator='SUPPLIER'` document via `fileVendorDocument`. All buyer
 * identity (tenant/owner/project) is resolved server-side inside the primitive —
 * never client-supplied.
 *
 * Manufacturer session auth via the ebatt_mfr_session cookie; rate limited 10 req /
 * 60 s per manufacturer user (mirrors the sibling `respond` route). Env from
 * `__cloudflare-context__`; params awaited (Next.js 15 / opennextjs-cloudflare).
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getManufacturerRfqById } from "@/lib/quotes/manufacturer-queries";
import { getManufacturerName } from "@/lib/quotes/response-queries";
import { vendorDocumentCategorySchema } from "@/lib/quotes/schemas";
import {
  fileVendorDocument,
  VendorDocError,
} from "@/lib/quotes/vendor-documents";
import { MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/**
 * Allowed content-types for a vendor-uploaded supporting document. The stored
 * `file_type` is later reflected verbatim as the `Content-Type` of an `inline`
 * download served to the BUYER (`doc-register/[docId]/download/route.ts:99-104`),
 * and this repo has no global CSP / `X-Content-Type-Options: nosniff`. So the
 * vendor-supplied MIME must be constrained to non-executable document types: an
 * unvalidated `text/html`/SVG upload would render as script in the buyer's
 * authenticated same-origin session when they open the document — a cross-principal
 * stored XSS (the identical SEC-333-S5-01 vector). Anything not in this set → 415.
 * Mirrors the shipped `ALLOWED_SCHEDULE_CONTENT_TYPES` (EBATT-333 S5). Empty/absent
 * MIME and `application/octet-stream` both fall through `.has()` and are rejected —
 * an unknown type served without `nosniff` is content-sniffable to HTML.
 */
const ALLOWED_VENDOR_DOC_CONTENT_TYPES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.ms-excel", // legacy .xls
  "application/msword", // legacy .doc
]);

// --- In-memory rate limiter (10 req / 60s per manufacturerUserId) ---
// Per-isolate, non-durable — the accepted tradeoff the sibling `respond` route
// carries (plan R5).

const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);

  if (!entry || now >= entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT) {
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
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for("__cloudflare-context__")
    ]?.env;
    // A missing DB or R2 binding is the #1 live-500 cause — fail loud, not later.
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Viewers may read the RFQ but cannot upload documents.
    if (auth.context.role === "viewer") {
      return apiError(
        "authorization_error",
        "Viewers cannot upload documents.",
        { status: 403, requestId },
      );
    }

    if (!checkRateLimit(auth.context.manufacturerUserId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please try again in a minute.",
        { status: 429, requestId },
      );
    }

    const { id: quoteRequestId } = await params;

    // Authz gate: null when this vendor was NOT sent this RFQ → 404, hiding
    // existence. `apiError` has no `not_found` member — use validation_error+404.
    const rfq = await getManufacturerRfqById(
      env.DB,
      quoteRequestId,
      auth.context.manufacturerId,
    );
    if (!rfq) {
      return apiError("validation_error", "RFQ not found", {
        status: 404,
        requestId,
      });
    }

    // Best-effort size pre-check (avoids buffering a huge body). Absent header →
    // 0 → skipped; the authoritative check is `file.size` below after parsing.
    const declaredLength = parseInt(
      request.headers.get("content-length") ?? "0",
      10,
    );
    if (declaredLength > MAX_UPLOAD_BYTES) {
      return apiError("validation_error", "File too large (max 50MB)", {
        status: 400,
        requestId,
      });
    }

    const formData = await request.formData();

    const file = formData.get("file");
    if (!(file instanceof File)) {
      return apiError("validation_error", "Missing file field", {
        status: 400,
        requestId,
      });
    }

    const category = vendorDocumentCategorySchema.safeParse(
      formData.get("docCategory"),
    );
    if (!category.success) {
      return apiError("validation_error", "Invalid or missing docCategory", {
        status: 400,
        requestId,
      });
    }

    // SECURITY GATE (load-bearing): constrain the vendor-supplied MIME to the safe
    // document allowlist BEFORE buffering or any D1/R2 write. See
    // ALLOWED_VENDOR_DOC_CONTENT_TYPES above (SEC-333-S5-01). 415 on anything else.
    const contentType = file.type;
    if (!ALLOWED_VENDOR_DOC_CONTENT_TYPES.has(contentType)) {
      return apiError("validation_error", "Unsupported file type", {
        status: 415,
        requestId,
      });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError("validation_error", "File too large (max 50MB)", {
        status: 400,
        requestId,
      });
    }

    // Defense-in-depth: strip control chars / CR-LF / quotes from the filename at
    // the write source. The buyer download route's sanitizer only strips `"`; a
    // CR/LF filename would throw (→ 500) when set as a Content-Disposition value.
    const safeFilename = file.name.replace(/[\r\n\x00-\x1f"]/g, "_");

    const manufacturerName =
      (await getManufacturerName(env.DB, auth.context.manufacturerId)) ??
      "Vendor";

    const result = await fileVendorDocument({
      db: env.DB,
      r2: env.PROJECT_DOCS,
      quoteRequestId,
      manufacturerId: auth.context.manufacturerId,
      manufacturerName,
      docType: category.data,
      fileBytes: await file.arrayBuffer(),
      filename: safeFilename,
      fileType: contentType,
    });

    return apiSuccess(
      { document: result },
      { standard: "EBATT-334", requestId, status: 201 },
    );
  } catch (error) {
    // Both VendorDocError codes (no_project AND project_not_found) → 422: the RFQ
    // has no fileable project. Everything else is unexpected → 500.
    if (error instanceof VendorDocError) {
      return apiError("validation_error", error.message, {
        status: 422,
        requestId,
        details: { code: error.code },
      });
    }
    console.error(
      JSON.stringify({
        event: "vendor_doc_upload_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
