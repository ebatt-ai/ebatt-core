/**
 * DELETE /api/v1/quotes/[id]/schedules/[scheduleId] — remove a blank schedule
 * link (EBATT-333 Sprint 2).
 *
 * Owner-only, blank-only. Deletes the `rfq_schedule_documents` link row only; the
 * underlying R2 object is content-addressed (shared/deduped) and intentionally
 * left in place (matches `deleteScheduleLink`'s JSDoc). A `completed` vendor upload
 * is NOT owner-deletable in v1 — the direction guard rejects it as 404.
 *
 * Auth: engineer session. Ownership (SPEC §7 invariant a): caller must own the RFQ
 * (and it must be project-linked); then the link must exist, belong to THIS RFQ,
 * and be a blank. Env from the `__cloudflare-context__` symbol; params awaited.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getScheduleLink,
  deleteScheduleLink,
} from "@/lib/quotes/schedule-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function DELETE(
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id: quoteId, scheduleId } = await params;

    // Ownership gate (SPEC §4.2): caller must own the RFQ and it must be project-linked.
    const rfq = await env.DB.prepare(
      `SELECT 1 AS ok
         FROM quote_requests qr
         JOIN project_contexts pc ON pc.id = qr.project_id
        WHERE qr.id = ?1 AND qr.user_id = ?2`,
    )
      .bind(quoteId, auth.context.userId)
      .first<{ ok: number }>();
    if (!rfq) {
      return apiError(
        "validation_error",
        "RFQ not found or not linked to a project",
        { status: 404, requestId },
      );
    }

    // Link must exist, belong to THIS RFQ, and be a blank (owners remove blanks only).
    const link = await getScheduleLink(env.DB, scheduleId);
    if (
      !link ||
      link.quoteRequestId !== quoteId ||
      link.direction !== "blank"
    ) {
      return apiError("validation_error", "Schedule not found", {
        status: 404,
        requestId,
      });
    }

    await deleteScheduleLink(env.DB, scheduleId);
    return apiSuccess(
      { deleted: true, scheduleId },
      { standard: "EBATT-333", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_schedule_delete_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
