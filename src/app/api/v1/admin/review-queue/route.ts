/**
 * GET /api/v1/admin/review-queue
 * Platform-operator-admin-gated (requirePlatformRole) cross-project review queue: pending transmittal acks, open RFIs,
 * and IFA (S2) documents from all projects.
 *
 * EBATT-029D Sprint 4.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export interface ReviewQueueItem {
  id: string;
  type: "transmittal" | "rfi" | "approval";
  projectId: string;
  title: string;
  reference: string;
  status: string;
  createdAt: number;
}

interface TransmittalRow {
  id: string;
  transmittal_no: string;
  subject: string;
  issued_at: number;
  project_id: string;
}

interface RfiRow {
  id: string;
  rfi_no: string;
  title: string;
  status: string;
  raised_at: number;
  project_id: string;
}

interface DocRow {
  id: string;
  doc_number: string;
  title: string;
  current_status: string;
  updated_at: number;
  project_id: string;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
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

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const [transmittalResult, rfiResult, docResult] = await Promise.all([
      env.DB.prepare(
        `SELECT t.id, t.transmittal_no, t.subject, t.issued_at, t.project_id
         FROM transmittals t
         WHERE EXISTS (
           SELECT 1 FROM transmittal_recipients tr
           JOIN transmittal_acks ta ON ta.recipient_id = tr.id
           WHERE tr.transmittal_id = t.id AND ta.ack_status = 'PENDING'
         )
         ORDER BY t.issued_at DESC
         LIMIT 50`,
      ).all<TransmittalRow>(),

      env.DB.prepare(
        `SELECT r.id, r.rfi_no, r.title, r.status, r.raised_at, r.project_id
         FROM rfis r
         WHERE r.status = 'OPEN'
         ORDER BY r.raised_at DESC
         LIMIT 50`,
      ).all<RfiRow>(),

      env.DB.prepare(
        `SELECT d.id, d.doc_number, d.title, d.current_status, d.updated_at, d.project_id
         FROM doc_register d
         WHERE d.current_status = 'S2'
         ORDER BY d.updated_at DESC
         LIMIT 50`,
      ).all<DocRow>(),
    ]);

    const transmittals: ReviewQueueItem[] = (
      transmittalResult.results ?? []
    ).map((t) => ({
      id: t.id,
      type: "transmittal" as const,
      projectId: t.project_id,
      title: t.subject,
      reference: t.transmittal_no,
      status: "PENDING_ACK",
      createdAt: t.issued_at,
    }));

    const rfis: ReviewQueueItem[] = (rfiResult.results ?? []).map((r) => ({
      id: r.id,
      type: "rfi" as const,
      projectId: r.project_id,
      title: r.title,
      reference: r.rfi_no,
      status: r.status,
      createdAt: r.raised_at,
    }));

    const approvals: ReviewQueueItem[] = (docResult.results ?? []).map(
      (d) => ({
        id: d.id,
        type: "approval" as const,
        projectId: d.project_id,
        title: d.title,
        reference: d.doc_number,
        status: d.current_status,
        createdAt: d.updated_at,
      }),
    );

    const items = [...transmittals, ...rfis, ...approvals].sort(
      (a, b) => b.createdAt - a.createdAt,
    );

    return apiSuccess(
      {
        items,
        counts: {
          transmittals: transmittals.length,
          rfis: rfis.length,
          approvals: approvals.length,
        },
      },
      { standard: "EBATT-029D", requestId },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      JSON.stringify({
        event: "review_queue_error",
        requestId,
        error: message,
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
