/**
 * POST /api/v1/expert-queue/[id]/reply — Consultant submits a reply
 * (EBATT-225 Sprint 3; EBATT-269 Sprint 1: client render + persist-first).
 *
 * The EXPERT_ADVICE PDF is now rendered in the consultant's browser and
 * uploaded as multipart/form-data; this route no longer renders server-side
 * (@react-pdf/renderer's renderToBuffer 500s on the Workers runtime —
 * drawings-500, #304). The route re-verifies the uploaded bytes' SHA-256 and
 * persists FIRST, before any thread/message write, so a persist failure can
 * no longer orphan conversation rows.
 *
 * Steps:
 *   1. Validate the consultant currently holds the in-progress request
 *      (single SELECT covers cross-user/cross-tenant/wrong-status; one 404
 *      message to avoid existence leak).
 *   2. Parse multipart body (replyText + pdfBlob File + sha256); size-guard
 *      pdfBlob against MAX_UPLOAD_BYTES; re-compute SHA-256 over the uploaded
 *      bytes and 400 on mismatch.
 *   3. Fetch original requester (for recipient email) + project_contexts row
 *      (save title, thread subject, Resend subject).
 *   4. saveGeneratedDocument with isProUpgrade=true + parentDocRegisterId —
 *      persist the uploaded PDF FIRST → flips placeholder doc_register from S0
 *      to S3 (rev 1). SaveValidationError → 400; any other throw → 500.
 *   5. INSERT thread (EXPERT_CONSULT) + INSERT messages row + UPDATE
 *      expert_requests.thread_id.
 *   6. UPDATE expert_requests SET status='answered' (guarded by meta.changes
 *      to handle concurrent-reply races).
 *   7. Dispatch Resend email to the originating user — degraded mode if
 *      RESEND_API_KEY or recipient email is unset (log + continue, do NOT
 *      500). Same pattern as the consultant-notification dispatch in Sprint 2.
 *
 * Atomicity note: D1 has no Workers-side multi-statement transactions, so
 * ordered writes are the only atomicity tool. Persisting BEFORE the
 * thread/message inserts means a persist failure orphans nothing. A failure
 * AFTER persist but DURING the inserts can still leave a saved doc with no
 * thread row — strictly better than the prior orphaned-thread case and
 * acceptable: the request stays in-progress, so a retry re-runs cleanly and
 * saveGeneratedDocument's idempotency window absorbs the duplicate persist.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { requireExpertOrSuperAdmin } from '@/lib/api/authorization';
import { saveGeneratedDocument, SaveValidationError } from '@/lib/doc-register/save';
import { computeSha256, MAX_UPLOAD_BYTES } from '@/lib/doc-register/storage';
import { applyStageProgress } from '@/lib/project-context/stage-progress';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { ExpertRequestRow } from '@/lib/expert/types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
  RESEND_API_KEY?: string;
}

// Field-shape validation for the multipart reply body. pdfBlob is read
// separately as a File (formData.get('pdfBlob') instanceof File).
const replyFieldsSchema = z.object({
  replyText: z.string().min(20).max(20_000),
  sha256: z
    .string()
    .length(64)
    .regex(/^[a-f0-9]+$/, 'sha256 must be 64 lowercase hex chars'),
});

const FROM_ADDRESS = 'eBatt.ai <noreply@ebatt.ai>';

interface ExpertReplyNotificationArgs {
  userEmail: string | null;
  projectName: string;
  expertRequestId: string;
}

/**
 * Resend dispatch helper for the "your expert review is ready" email
 * (EBATT-225 §2.2 step 5). Degraded mode mirrors Sprint 2's consultant-
 * notification helper: missing API key OR missing recipient logs a
 * structured warning and returns false — the caller's response is still 200.
 */
async function dispatchExpertReplyNotification(
  env: Env,
  args: ExpertReplyNotificationArgs,
): Promise<boolean> {
  if (!env.RESEND_API_KEY || !args.userEmail) {
    console.warn(
      JSON.stringify({
        event: 'expert_reply_notification_skipped',
        reason: !env.RESEND_API_KEY ? 'no_resend_api_key' : 'no_recipient_email',
        expertRequestId: args.expertRequestId,
      }),
    );
    return false;
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: args.userEmail,
        subject: `Your expert review is ready (${args.projectName})`,
        text: `An expert has reviewed your request and posted a reply.\n\nOpen your project to view the full advice in your Documents card.\n\n— eBatt.ai`,
      }),
    });
    if (!response.ok) {
      console.error(
        JSON.stringify({
          event: 'expert_reply_notification_non_2xx',
          expertRequestId: args.expertRequestId,
          httpStatus: response.status,
        }),
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_reply_notification_dispatch_failed',
        expertRequestId: args.expertRequestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return false;
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for('__cloudflare-context__')
    ]?.env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const gate = requireExpertOrSuperAdmin(auth.context);
    if (!gate.authorized) {
      return apiError('authorization_error', 'expert_role_required', {
        status: gate.status,
        requestId,
        details: { code: 'expert_role_required' },
      });
    }

    const { id } = await params;
    if (!id) {
      return apiError('validation_error', 'expert_request_id_required', { requestId });
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return apiError('validation_error', 'Invalid multipart form data', { requestId });
    }
    const parsed = replyFieldsSchema.safeParse({
      replyText: formData.get('replyText'),
      sha256: formData.get('sha256'),
    });
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid reply body', {
        requestId,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const pdfEntry = formData.get('pdfBlob');
    if (!(pdfEntry instanceof File)) {
      return apiError('validation_error', 'Missing pdfBlob field', { requestId });
    }
    if (pdfEntry.size > MAX_UPLOAD_BYTES) {
      return apiError('validation_error', 'PDF exceeds maximum upload size', { requestId });
    }

    // Step 1: scope the row by (id, tenant, expert_user_id, status='in-progress').
    // Cross-user / cross-tenant / wrong-status all collapse into one 404 to
    // avoid existence leaks.
    const row = await env.DB.prepare(
      `SELECT * FROM expert_requests
        WHERE id = ?
          AND tenant_id = ?
          AND expert_user_id = ?
          AND status = 'in-progress'`,
    )
      .bind(id, auth.context.tenantId, auth.context.userId)
      .first<ExpertRequestRow>();

    if (!row) {
      return apiError('validation_error', 'expert_request_not_claimable', {
        status: 404,
        requestId,
      });
    }

    if (!row.doc_register_id) {
      // Defensive: every Sprint-2 createExpertRequest backfills this. If
      // we land here something earlier was incomplete — treat as 409.
      return apiError('validation_error', 'expert_request_missing_placeholder', {
        status: 409,
        requestId,
      });
    }

    // Step 2: original requester (recipient email).
    // L3 (EBATT-225 Sprint 5): tenant-scope the lookup. The user_id is unique
    // but every other SELECT in this module is tenant-scoped — defensive parity.
    const requester = await env.DB.prepare(
      'SELECT id, email FROM users WHERE id = ? AND tenant_id = ?',
    )
      .bind(row.user_id, auth.context.tenantId)
      .first<{ id: string; email: string | null }>();

    // Step 3: project context (PDF header).
    const project = await env.DB.prepare(
      'SELECT id, name, project_code, stage FROM project_contexts WHERE id = ? AND tenant_id = ?',
    )
      .bind(row.project_context_id, auth.context.tenantId)
      .first<{ id: string; name: string; project_code: string; stage: number }>();

    if (!project) {
      return apiError('validation_error', 'project_not_found', {
        status: 404,
        requestId,
      });
    }

    // Step 4: verify uploaded-PDF integrity. The browser rendered the
    // EXPERT_ADVICE PDF (ExpertAdvicePDF) and computed its SHA-256; re-compute
    // over the uploaded bytes here and reject on mismatch — never trust the
    // client SHA blindly. pdfEntry.arrayBuffer() is already an ArrayBuffer,
    // exactly what saveGeneratedDocument's pdfBytes param expects.
    const pdfBytes = await pdfEntry.arrayBuffer();
    const serverSha = await computeSha256(pdfBytes);
    if (serverSha !== parsed.data.sha256) {
      return apiError('validation_error', 'SHA-256 integrity check failed', { requestId });
    }

    // Step 5: saveGeneratedDocument as a new revision on the placeholder —
    // PERSIST FIRST, before any thread/message write, so a persist failure
    // orphans nothing. Pro-upgrade branch reuses the placeholder
    // docRegisterId, increments current_rev to 1, and save.ts flips
    // current_status to 'S3'. Authority is unchanged: userId is the requester
    // (row.user_id), which save.ts gates against parent.user_id — NOT the
    // consultant caller.
    let saved;
    try {
      saved = await saveGeneratedDocument({
        db: env.DB,
        r2: env.PROJECT_DOCS,
        tenantId: auth.context.tenantId,
        userId: row.user_id,
        projectId: row.project_context_id,
        docType: 'EXPERT_ADVICE',
        pdfBytes,
        clientSha: parsed.data.sha256,
        status: 'S3',
        isProUpgrade: true,
        parentDocRegisterId: row.doc_register_id,
        title: `Expert Advice — ${project.name}`,
      });
    } catch (err) {
      if (err instanceof SaveValidationError) {
        return apiError('validation_error', err.message, { requestId });
      }
      throw err;
    }

    // Step 6: thread + message + backfill expert_requests.thread_id. These
    // run AFTER the persist above, so no conversation row exists if the save
    // failed.
    // Note: threads.project_id / messages.project_id are polymorphic project
    // references — the RFI/comms surface writes project_workflows ids, this
    // expert-consult surface writes project_context_id. Migration 0055 dropped
    // the obsolete single-table FK to project_workflows(id) on both columns
    // (it 500'd this route's INSERTs — GitHub #333), so project_context_id is
    // now persisted without violating any FK.
    const threadId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
       VALUES (?, ?, 'EXPERT_CONSULT', ?, ?)`,
    )
      .bind(threadId, row.project_context_id, `Expert advice — ${project.name}`, auth.context.userId)
      .run();

    const messageId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO messages
         (id, thread_id, project_id, direction, channel, from_party_id, body, created_by)
       VALUES (?, ?, ?, 'OUTBOUND', 'PORTAL', ?, ?, ?)`,
    )
      .bind(
        messageId,
        threadId,
        row.project_context_id,
        auth.context.userId,
        parsed.data.replyText,
        auth.context.userId,
      )
      .run();

    await env.DB.prepare(
      `UPDATE expert_requests SET thread_id = ? WHERE id = ? AND tenant_id = ?`,
    )
      .bind(threadId, row.id, auth.context.tenantId)
      .run();

    // Step 7: flip expert_requests to answered. Guard with meta.changes —
    // a concurrent reply (same expert, two retries) loses the race here
    // and we surface the existing answered state without re-dispatching.
    const flipResult = await env.DB.prepare(
      `UPDATE expert_requests
          SET status = 'answered', answered_at = unixepoch()
        WHERE id = ? AND tenant_id = ? AND status = 'in-progress'`,
    )
      .bind(row.id, auth.context.tenantId)
      .run();

    let notifiedUser = false;
    if (flipResult.meta?.changes === 1) {
      // Step 8: Resend dispatch — only on the winning flip to avoid double-emails.
      notifiedUser = await dispatchExpertReplyNotification(env, {
        userEmail: requester?.email ?? null,
        projectName: project.name,
        expertRequestId: row.id,
      });

      // EBATT-327 S3b / EBATT-545: on the winning flip, advance the requester's
      // project stage high-water mark to 6 (Risk). No stage status is written —
      // `statuses` is ignored since PRD D5; statuses are derived on read. Scoped
      // to row.user_id (the owner) — NOT the consultant caller
      // (auth.context.userId); applyStageProgress is user-scoped so a wrong scope
      // would silently no-op. Best-effort in its OWN try/catch so an emit failure
      // cannot reach the route's outer catch (which returns a 500 on an
      // already-persisted reply).
      try {
        await applyStageProgress(env.DB, row.project_context_id, row.user_id, {
          targetStage: 6,
          statuses: { 6: 'complete' },
        });
      } catch (err) {
        console.error(
          JSON.stringify({
            event: 'expert_reply_stage_emit_failed',
            expertRequestId: row.id,
            projectId: row.project_context_id,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    return apiSuccess(
      {
        docRegisterId: saved.docRegisterId,
        docVersionId: saved.docVersionId,
        threadId,
        notifiedUser,
      },
      { standard: 'EBATT-225', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_queue_reply_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
