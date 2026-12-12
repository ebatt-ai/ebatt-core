/**
 * GET /api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download — Vendor
 * blank-schedule download (EBATT-333 Sprint 4).
 *
 * Streams a blank technical schedule's current-version bytes from PROJECT_DOCS to
 * a targeted vendor. Two authorization checks: (1) the vendor must have been sent
 * this RFQ (`getManufacturerRfqById` returns null otherwise → 404); (2) the link
 * must be a `direction='blank'` row belonging to this RFQ. Vendor completions are
 * listed (see the sibling list route) but NOT downloadable here (a completed link
 * → 404); the buyer downloads completions via `GET /api/v1/doc-register/[docId]/download`.
 *
 * The buyer download route checks `project_contexts` ownership and is not usable
 * by a vendor (SPEC §2.3), so vendors get this dedicated portal-authorized route.
 *
 * Env is read from the `__cloudflare-context__` symbol; params are awaited.
 * Mirrors the R2 stream-through in `doc-register/[docId]/download/route.ts`.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiError } from "@/lib/api/response";
import { getManufacturerRfqById } from "@/lib/quotes/manufacturer-queries";
import { getScheduleLink } from "@/lib/quotes/schedule-queries";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/** Current-version file locator for a schedule doc (ScheduleDocRow has no r2_key). */
interface VersionRow {
  r2_key: string;
  filename: string;
  file_type: string | null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; scheduleId: string }> },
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
      // A missing R2 binding is the #1 live-500 cause — fail loud with 503.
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

    const { id: quoteId, scheduleId } = await params;

    // Authz step 1: vendor must have been sent this RFQ.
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

    // Authz step 2: link must be a BLANK belonging to this RFQ. A completed link
    // or a link from another RFQ → 404 (vendors download blanks only here).
    const link = await getScheduleLink(env.DB, scheduleId);
    if (!link || link.quoteRequestId !== quoteId || link.direction !== "blank") {
      return apiError("validation_error", "Schedule not found", {
        status: 404,
        requestId,
      });
    }

    // Resolve the current-rev file (ScheduleDocRow carries no r2_key).
    const ver = await env.DB.prepare(
      `SELECT v.r2_key, v.filename, v.file_type
         FROM doc_versions v
         JOIN doc_register d ON d.id = v.doc_id AND v.rev_number = d.current_rev
        WHERE v.doc_id = ?1`,
    )
      .bind(link.docId)
      .first<VersionRow>();
    if (!ver) {
      return apiError("validation_error", "File missing", {
        status: 404,
        requestId,
      });
    }

    const obj = await env.PROJECT_DOCS.get(ver.r2_key);
    if (!obj) {
      // Data-integrity event: doc_versions row references an R2 key that is gone.
      console.warn(
        JSON.stringify({
          event: "manufacturer_schedule_r2_miss",
          requestId,
          r2Key: ver.r2_key,
        }),
      );
      return apiError("validation_error", "File missing", {
        status: 404,
        requestId,
      });
    }

    // Broad filename sanitization (SPEC:447) — collapse every character outside
    // [A-Za-z0-9._-] to `_` to prevent Content-Disposition header/CRLF injection.
    const safeFilename = ver.filename.replace(/[^\w.\-]/g, "_");
    return new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type": ver.file_type || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "Cache-Control": "private, max-age=900",
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_schedule_download_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
