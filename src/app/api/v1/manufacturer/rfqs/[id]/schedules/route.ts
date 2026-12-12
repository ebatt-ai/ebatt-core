/**
 * /api/v1/manufacturer/rfqs/[id]/schedules — Vendor technical-schedule read + write.
 *
 * GET (Sprint 4): lists the RFQ's blank schedules + THIS vendor's own completions
 *   (never another vendor's — SPEC §7 invariant e).
 * POST (Sprint 5): a targeted vendor uploads a COMPLETED schedule (multipart
 *   `file`) into the BUYER's project register (`TECH_SCHEDULE`,
 *   `originator='SUPPLIER'`, `user_id` = RFQ owner) linked `direction='completed'`,
 *   `manufacturer_id` = this vendor, via `rfq_schedule_documents` (migration 0071).
 *   All buyer identity is DERIVED SERVER-SIDE — never client-supplied (SPEC §7
 *   invariant d); a `viewer` is refused (403).
 *
 * Authz for both verbs is the reused `getManufacturerRfqById` JOIN (null → 404 for
 * a non-targeted vendor, SPEC §7 invariant b). Env from `__cloudflare-context__`;
 * params awaited. POST mirrors the buyer attach POST in `quotes/[id]/schedules`.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getManufacturerRfqById } from "@/lib/quotes/manufacturer-queries";
import {
  createScheduleLink,
  listScheduleDocsForRfq,
} from "@/lib/quotes/schedule-queries";
import {
  createDocInRegister,
  createDocVersion,
} from "@/lib/doc-register/queries";
import { uploadAndFinalize, MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/**
 * Allowed content-types for a vendor-uploaded completed schedule (SPEC §5.1:71 —
 * v1 treats a schedule as "an opaque file (PDF/XLSX/DOCX)"). The stored
 * `file_type` is later reflected verbatim as the `Content-Type` of an `inline`
 * download served to the BUYER (`doc-register/[docId]/download/route.ts:103-104`),
 * and there is no global CSP/`nosniff`. So the vendor-supplied MIME must be
 * constrained to non-executable document types: an unvalidated `text/html`/SVG
 * upload would render as script in the buyer's authenticated same-origin session
 * (SEC-333-S5-01, cross-principal stored XSS). Anything not in this set → 415.
 * This mirrors the buyer save path, which pins `file_type='application/pdf'`
 * (`src/lib/doc-register/save.ts:238`), generalised to the document types a
 * vendor upload legitimately carries. `application/octet-stream` is deliberately
 * excluded — an unknown type served without `nosniff` can be sniffed to HTML.
 */
const ALLOWED_SCHEDULE_CONTENT_TYPES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.ms-excel", // legacy .xls
  "application/msword", // legacy .doc
]);

/**
 * Buyer RFQ owner + project + tenant, derived server-side for a vendor upload
 * (SPEC §7 invariant d). No `AND qr.user_id = ?` clause — the vendor is not the
 * owner; the `getManufacturerRfqById` JOIN is the authz gate. Null row → 404.
 */
interface RfqBuyerRow {
  user_id: string;
  project_id: string;
  tenant_id: string;
}

async function loadRfqBuyer(
  db: D1Database,
  quoteId: string,
): Promise<RfqBuyerRow | null> {
  return db
    .prepare(
      `SELECT qr.user_id, qr.project_id, pc.tenant_id
         FROM quote_requests qr
         JOIN project_contexts pc ON pc.id = qr.project_id
        WHERE qr.id = ?1`,
    )
    .bind(quoteId)
    .first<RfqBuyerRow>();
}

/**
 * Resolve the vendor's own display name for the doc title (R1: ManufacturerRfqRow
 * carries no vendor-name field). Falls back to "Vendor" — the title is cosmetic
 * (buyer-side grouping resolves the name from its own JOIN).
 */
async function resolveVendorName(
  db: D1Database,
  manufacturerId: number,
): Promise<string> {
  const row = await db
    .prepare(`SELECT name FROM manufacturers WHERE id = ?1`)
    .bind(manufacturerId)
    .first<{ name: string }>();
  return row?.name ?? "Vendor";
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
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }
    // A missing R2 binding is the #1 live-500 cause — fail loud, not on the PUT.
    if (!env?.PROJECT_DOCS) {
      return apiError("internal_error", "Storage not configured", {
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

    // Viewers may read the RFQ but cannot upload completions (SPEC §5:473).
    // `authorization_error` (403) is a valid apiError union member; `not_found`
    // is NOT (R2), so all 404s below use `validation_error` + { status: 404 }.
    if (auth.context.role === "viewer") {
      return apiError(
        "authorization_error",
        "Viewers cannot upload completed schedules",
        { status: 403, requestId },
      );
    }

    const { id: quoteId } = await params;

    // Authz gate (SPEC §7 invariant b): null when this vendor was NOT sent this
    // RFQ → 404, hiding existence.
    const rfq = await getManufacturerRfqById(
      env.DB,
      quoteId,
      auth.context.manufacturerId,
    );
    if (!rfq) {
      return apiError("validation_error", "RFQ not found", {
        status: 404,
        requestId,
      });
    }

    // Derive the BUYER's owner/project/tenant server-side (SPEC §7 invariant d).
    const buyer = await loadRfqBuyer(env.DB, quoteId);
    if (!buyer) {
      return apiError("validation_error", "RFQ project missing", {
        status: 404,
        requestId,
      });
    }

    const vendorName = await resolveVendorName(
      env.DB,
      auth.context.manufacturerId,
    );

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return apiError("validation_error", "Missing file", {
        status: 400,
        requestId,
      });
    }

    // Constrain the vendor-supplied MIME to the safe document allowlist BEFORE
    // buffering (SEC-333-S5-01): the stored type is reflected as an `inline`
    // Content-Type to the buyer, so a `text/html`/SVG upload would be stored XSS
    // in the buyer's authenticated session. 415 on anything else.
    const contentType = file.type;
    if (!ALLOWED_SCHEDULE_CONTENT_TYPES.has(contentType)) {
      return apiError("validation_error", "Unsupported file type", {
        status: 415,
        requestId,
      });
    }

    const data = await file.arrayBuffer();
    if (data.byteLength > MAX_UPLOAD_BYTES) {
      return apiError("validation_error", "File too large", {
        status: 413,
        requestId,
      });
    }

    // Buyer's project doc, attributed to the RFQ owner (doc_register.user_id is a
    // NOT NULL FK → users(id); a manufacturer user is not a users row).
    const doc = await createDocInRegister(env.DB, {
      tenantId: buyer.tenant_id,
      projectId: buyer.project_id,
      title: `${vendorName} — Technical Schedule`,
      docType: "TECH_SCHEDULE",
      originator: "SUPPLIER",
      createdBy: buyer.user_id,
    });

    const up = await uploadAndFinalize(env.PROJECT_DOCS, doc.id, data, contentType);

    const versionResult = await createDocVersion(env.DB, {
      tenantId: buyer.tenant_id,
      docId: doc.id,
      projectId: buyer.project_id,
      sha256: up.sha256,
      r2Key: up.r2Key,
      fileSizeBytes: up.fileSizeBytes,
      filename: file.name || "schedule",
      fileType: contentType,
      createdBy: buyer.user_id,
    });
    if (!versionResult.success) {
      return apiError("internal_error", "Failed to store schedule version", {
        status: 500,
        requestId,
      });
    }

    // Vendor attribution lives on the link row: manufacturer_id = this vendor,
    // created_by = the manufacturer user (a manufacturer_users.id, not a users.id).
    await createScheduleLink(env.DB, {
      quoteRequestId: quoteId,
      manufacturerId: auth.context.manufacturerId,
      docId: doc.id,
      direction: "completed",
      createdBy: auth.context.manufacturerUserId,
    });

    return apiSuccess(
      { docId: doc.id },
      { standard: "EBATT-333", requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_schedule_upload_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for("__cloudflare-context__")
    ]?.env;
    if (!env?.DB) {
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

    const { id: quoteId } = await params;

    // Authz gate: null when this vendor was NOT sent this RFQ → 404.
    const rfq = await getManufacturerRfqById(
      env.DB,
      quoteId,
      auth.context.manufacturerId,
    );
    if (!rfq) {
      return apiError("validation_error", "RFQ not found", {
        status: 404,
        requestId,
      });
    }

    // `listScheduleDocsForRfq` returns EVERY vendor's completions. Filter to blanks
    // (RFQ-wide, manufacturerId === null) + THIS vendor's own completions only
    // (SPEC §7 invariant e). Returning it unfiltered leaks other vendors' schedules.
    const all = await listScheduleDocsForRfq(env.DB, quoteId);
    const schedules = all.filter(
      (r) =>
        r.direction === "blank" ||
        r.manufacturerId === auth.context.manufacturerId,
    );

    return apiSuccess({ schedules }, { standard: "EBATT-333", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_schedule_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
