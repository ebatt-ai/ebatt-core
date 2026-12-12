/**
 * /api/v1/quotes/[id]/schedules — Buyer technical-schedule attach + list
 * (EBATT-333 Sprint 2).
 *
 * POST: the RFQ owner attaches a blank technical-schedule file (multipart `file`).
 *   The bytes are stored in `doc_register` as `TECH_SCHEDULE` (`originator='USER'`)
 *   and linked to the RFQ as `direction='blank'`, `manufacturer_id=NULL` via the
 *   `rfq_schedule_documents` link table (migration 0071).
 * GET: list all schedules (blanks + completed) for the RFQ, newest first.
 *
 * Auth: engineer session (`authenticateRequest`). Ownership (SPEC §7 invariant a):
 * the RFQ must be owned by the caller AND linked to a `project_contexts` project.
 * The single ownership JOIN (SPEC §4.2) returns a null row for BOTH "not owner"
 * and "no project", so both correctly yield 404 (hiding existence + guiding the
 * "attach this RFQ to a project first" UX).
 *
 * Env is read from the `__cloudflare-context__` symbol (Next.js 15 on Workers);
 * route params are an awaited Promise. Mirrors `quotes/[id]/submit/route.ts` and
 * the multipart create-doc→upload→create-version sequence in `doc-register/save`.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  createDocInRegister,
  createDocVersion,
} from "@/lib/doc-register/queries";
import { uploadAndFinalize, MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import {
  createScheduleLink,
  listScheduleDocsForRfq,
} from "@/lib/quotes/schedule-queries";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/** RFQ ownership + project + tenant, resolved by the SPEC §4.2 one-query gate. */
interface RfqOwnerRow {
  project_id: string;
  tenant_id: string;
}

// In-memory rate limiter: 20 requests/min/user (parity with sibling quotes routes).
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT) {
    return false;
  }
  entry.count++;
  return true;
}

/**
 * RFQ ownership + project + tenant in one query (SPEC §4.2). A null row means
 * either the caller does not own the RFQ or the RFQ has no `project_id` — both 404.
 */
async function loadOwnedRfq(
  db: D1Database,
  quoteId: string,
  userId: string,
): Promise<RfqOwnerRow | null> {
  return db
    .prepare(
      `SELECT qr.project_id, pc.tenant_id
         FROM quote_requests qr
         JOIN project_contexts pc ON pc.id = qr.project_id
        WHERE qr.id = ?1 AND qr.user_id = ?2`,
    )
    .bind(quoteId, userId)
    .first<RfqOwnerRow>();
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
    if (!env?.PROJECT_DOCS) {
      return apiError("internal_error", "Storage not configured", {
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

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before attaching more schedules.",
        { status: 429, requestId },
      );
    }

    const { id: quoteId } = await params;
    const rfq = await loadOwnedRfq(env.DB, quoteId, auth.context.userId);
    if (!rfq) {
      return apiError(
        "validation_error",
        "RFQ not found or not linked to a project",
        { status: 404, requestId },
      );
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return apiError("validation_error", "Missing file", {
        status: 400,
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

    const contentType = file.type || "application/octet-stream";

    const doc = await createDocInRegister(env.DB, {
      tenantId: rfq.tenant_id,
      projectId: rfq.project_id,
      title: file.name || "Technical Schedule",
      docType: "TECH_SCHEDULE",
      originator: "USER",
      createdBy: auth.context.userId,
    });

    const up = await uploadAndFinalize(env.PROJECT_DOCS, doc.id, data, contentType);

    const versionResult = await createDocVersion(env.DB, {
      tenantId: rfq.tenant_id,
      docId: doc.id,
      projectId: rfq.project_id,
      sha256: up.sha256,
      r2Key: up.r2Key,
      fileSizeBytes: up.fileSizeBytes,
      filename: file.name || "schedule",
      fileType: contentType,
      createdBy: auth.context.userId,
    });
    if (!versionResult.success) {
      return apiError("internal_error", "Failed to store schedule version", {
        status: 500,
        requestId,
      });
    }

    const scheduleId = await createScheduleLink(env.DB, {
      quoteRequestId: quoteId,
      manufacturerId: null,
      docId: doc.id,
      direction: "blank",
      createdBy: auth.context.userId,
    });

    return apiSuccess(
      { scheduleId, docId: doc.id },
      { standard: "EBATT-333", requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_schedule_attach_error",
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id: quoteId } = await params;
    const rfq = await loadOwnedRfq(env.DB, quoteId, auth.context.userId);
    if (!rfq) {
      return apiError(
        "validation_error",
        "RFQ not found or not linked to a project",
        { status: 404, requestId },
      );
    }

    const schedules = await listScheduleDocsForRfq(env.DB, quoteId);
    return apiSuccess({ schedules }, { standard: "EBATT-333", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_schedule_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
