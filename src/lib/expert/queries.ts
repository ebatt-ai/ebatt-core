/**
 * D1 query helpers for the Expert Support Surface (EBATT-225 Sprint 2).
 *
 * Three helpers:
 *  - createExpertRequest: debit 5 credits, INSERT expert_requests (pending),
 *    INSERT placeholder doc_register row (S0, current_rev=0), backfill
 *    expert_requests.doc_register_id.
 *  - cancelExpertRequest: idempotent cancel scoped to (tenant_id, user_id),
 *    refund 5 credits when transitioning pending → cancelled, flip the
 *    placeholder doc_register row to S5.
 *  - listExpertAdviceForProject: SELECT recent EXPERT_ADVICE rows for the
 *    Sprint-5 assembleProjectContext deference layer.
 *
 * Atomicity note: D1 has no multi-statement transactions on Workers and the
 * credit primitive (useCreditsForExpertRequest) does its own SELECT+UPDATE
 * pair, so it does not compose with env.DB.batch([...]). We use sequential
 * prepares; on partial failure (debit succeeded but later INSERT failed) the
 * caller is expected to surface the error and the operator runs a manual
 * reconciliation against expert_requests.credits_charged — same pattern as
 * useCreditsForPackage.
 *
 * All three helpers honor tenant scoping (tenant_id in every WHERE clause)
 * to preserve cross-tenant isolation per NFR-sec-3.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import {
  useCreditsForExpertRequest,
  refundCreditsForExpertRequest,
  getCreditBalance,
} from '@/lib/credits/manager';
import { generateDocNumber } from '@/lib/doc-register/doc-number';
import { applyStageProgress } from '@/lib/project-context/stage-progress';
import { CREDITS_PER_EXPERT_REQUEST } from './types';
import type { BookingStatus, ExpertRequestStatus } from './types';

interface CloudflareEnv {
  DB: D1Database;
}

export interface CreateExpertRequestArgs {
  tenantId: string;
  userId: string;
  projectContextId: string;
  questionBody: string;
  includeChatTranscript?: boolean;
}

export type CreateExpertRequestResult =
  | {
      ok: true;
      expertRequestId: string;
      docRegisterPlaceholderId: string;
      creditsCharged: number;
      creditsRemaining: number;
    }
  | { ok: false; code: 'INSUFFICIENT_CREDITS'; creditsRemaining: number };

export async function createExpertRequest(
  env: CloudflareEnv,
  args: CreateExpertRequestArgs,
): Promise<CreateExpertRequestResult> {
  const debit = await useCreditsForExpertRequest(args.userId, env);
  if (!debit.success) {
    return {
      ok: false,
      code: 'INSUFFICIENT_CREDITS',
      creditsRemaining: debit.remaining_balance,
    };
  }

  const expertRequestId = crypto.randomUUID();
  const docRegisterPlaceholderId = crypto.randomUUID();
  const includeFlag = args.includeChatTranscript ? 1 : 0;

  const { docNumber } = await generateDocNumber({
    db: env.DB,
    tenantId: args.tenantId,
    projectId: args.projectContextId,
    docType: 'EXPERT_ADVICE',
  });

  await env.DB.prepare(
    `INSERT INTO expert_requests (
       id, tenant_id, user_id, project_context_id, status,
       question_body, include_chat_transcript, credits_charged
     ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
  )
    .bind(
      expertRequestId,
      args.tenantId,
      args.userId,
      args.projectContextId,
      args.questionBody,
      includeFlag,
      CREDITS_PER_EXPERT_REQUEST,
    )
    .run();

  // Placeholder doc_register row — current_rev=0 marks "no version yet";
  // Sprint 3's reply flow calls saveGeneratedDocument with isProUpgrade=true
  // and parentDocRegisterId=this id, producing rev_number=1 on the actual PDF.
  await env.DB.prepare(
    `INSERT INTO doc_register
       (id, tenant_id, project_id, doc_number, title, doc_type,
        originator, current_rev, current_status, user_id)
     VALUES (?, ?, ?, ?, ?, 'EXPERT_ADVICE', 'USER', 0, 'S0', ?)`,
  )
    .bind(
      docRegisterPlaceholderId,
      args.tenantId,
      args.projectContextId,
      docNumber,
      'Expert Advice (pending)',
      args.userId,
    )
    .run();

  // L1 fix (EBATT-225 Sprint 3 carry-forward): scope the backfill UPDATE by
  // tenant_id alongside the UUID. Defense-in-depth — the UUID is unique so
  // the bound id alone would suffice, but every other UPDATE in this module
  // is tenant-scoped and an unscoped write here is a footgun if a future
  // refactor changes id generation.
  await env.DB.prepare(
    `UPDATE expert_requests SET doc_register_id = ? WHERE id = ? AND tenant_id = ?`,
  )
    .bind(docRegisterPlaceholderId, expertRequestId, args.tenantId)
    .run();

  // EBATT-327 S3b / EBATT-545: advance the linked project's stage high-water mark
  // to 6 (Risk assessment). No stage status is written — `statuses` is ignored
  // since PRD D5; statuses are derived on read. Best-effort: an emit failure must
  // NOT fail the request-create (credits already debited, rows already written).
  try {
    await applyStageProgress(env.DB, args.projectContextId, args.userId, {
      targetStage: 6,
      statuses: { 6: 'touched' },
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'expert_request_stage_emit_failed',
        expertRequestId,
        projectId: args.projectContextId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  const updatedBalance = await getCreditBalance(args.userId, env);

  return {
    ok: true,
    expertRequestId,
    docRegisterPlaceholderId,
    creditsCharged: CREDITS_PER_EXPERT_REQUEST,
    creditsRemaining: updatedBalance?.total_credits ?? 0,
  };
}

export interface CancelExpertRequestArgs {
  tenantId: string;
  userId: string;
  expertRequestId: string;
}

export type CancelExpertRequestResult =
  | { ok: true; refunded: number; creditsRemaining: number; alreadyCancelled: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'NOT_PENDING' };

export async function cancelExpertRequest(
  env: CloudflareEnv,
  args: CancelExpertRequestArgs,
): Promise<CancelExpertRequestResult> {
  const row = await env.DB.prepare(
    `SELECT id, status, doc_register_id
       FROM expert_requests
      WHERE id = ? AND tenant_id = ? AND user_id = ?`,
  )
    .bind(args.expertRequestId, args.tenantId, args.userId)
    .first<{ id: string; status: ExpertRequestStatus; doc_register_id: string | null }>();

  if (!row) {
    return { ok: false, code: 'NOT_FOUND' };
  }

  if (row.status === 'cancelled' || row.status === 'refunded') {
    const balance = await getCreditBalance(args.userId, env);
    return {
      ok: true,
      refunded: 0,
      creditsRemaining: balance?.total_credits ?? 0,
      alreadyCancelled: true,
    };
  }

  if (row.status !== 'pending') {
    return { ok: false, code: 'NOT_PENDING' };
  }

  // M1 fix (EBATT-225 Sprint 3 carry-forward): the in-memory status check above
  // is not a serialization point. Two concurrent DELETE callers can both pass
  // it while seeing 'pending', then race the UPDATE. The `AND status='pending'`
  // clause serialises the writes — only one UPDATE flips the row (changes=1);
  // the loser sees changes=0. Without this guard, both winners would call
  // refundCreditsForExpertRequest and the user would be double-refunded.
  const updateResult = await env.DB.prepare(
    `UPDATE expert_requests
        SET status = 'cancelled', cancelled_at = unixepoch()
      WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending'`,
  )
    .bind(args.expertRequestId, args.tenantId, args.userId)
    .run();

  if (updateResult.meta?.changes !== 1) {
    // Lost the race — another concurrent caller already cancelled this row.
    // Treat as idempotent: do not refund, do not re-flip the placeholder doc.
    const balance = await getCreditBalance(args.userId, env);
    return {
      ok: true,
      refunded: 0,
      creditsRemaining: balance?.total_credits ?? 0,
      alreadyCancelled: true,
    };
  }

  const refund = await refundCreditsForExpertRequest(args.userId, env);

  if (row.doc_register_id) {
    await env.DB.prepare(
      `UPDATE doc_register
          SET current_status = 'S5', updated_at = unixepoch()
        WHERE id = ? AND tenant_id = ?`,
    )
      .bind(row.doc_register_id, args.tenantId)
      .run();
  }

  return {
    ok: true,
    refunded: CREDITS_PER_EXPERT_REQUEST,
    creditsRemaining: refund.remaining_balance,
    alreadyCancelled: false,
  };
}

/** Sprint-4 hook: most-recent expert request for a project + user (for the
 * AskAnExpertCard right-rail card on /projects/[id]). Returns the fields the
 * card needs (id, status, submittedAt, docRegisterId) plus the cal.com booking
 * state (scheduledAt, bookingStatus — EBATT-283) so the card can render the
 * scheduled call without a second query, keeping the request body out of the
 * client props.
 */
export interface ExpertRequestSummary {
  id: string;
  status: ExpertRequestStatus;
  submittedAt: number;
  docRegisterId: string | null;
  scheduledAt: number | null;
  bookingStatus: BookingStatus | null;
}

export async function getMostRecentExpertRequestForProject(
  db: D1Database,
  tenantId: string,
  userId: string,
  projectContextId: string,
): Promise<ExpertRequestSummary | null> {
  const row = await db
    .prepare(
      `SELECT id, status, submitted_at, doc_register_id, scheduled_at, booking_status
         FROM expert_requests
        WHERE tenant_id = ?
          AND user_id = ?
          AND project_context_id = ?
          AND status IN ('pending', 'in-progress', 'answered')
        ORDER BY submitted_at DESC
        LIMIT 1`,
    )
    .bind(tenantId, userId, projectContextId)
    .first<{
      id: string;
      status: ExpertRequestStatus;
      submitted_at: number;
      doc_register_id: string | null;
      scheduled_at: number | null;
      booking_status: BookingStatus | null;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    submittedAt: row.submitted_at,
    docRegisterId: row.doc_register_id,
    scheduledAt: row.scheduled_at,
    bookingStatus: row.booking_status,
  };
}

/**
 * Link a confirmed cal.com booking to an expert_requests row (EBATT-283).
 *
 * Resolves by `id` (the webhook has already mapped the booking → row, either
 * via booking metadata or findExpertRequestByBookingUid), so it is tenant-
 * agnostic by id — the id is a UUID and globally unique. Idempotent: re-running
 * for the same booking writes the same column values, so a replayed
 * BOOKING_CREATED is a no-op-equivalent overwrite. Returns `{ changed }` from
 * meta.changes (0 when the id does not exist).
 */
export async function linkBookingToExpertRequest(
  env: CloudflareEnv,
  args: {
    expertRequestId: string;
    bookingUid: string;
    scheduledAt: number;
    status: BookingStatus;
  },
): Promise<{ changed: boolean }> {
  const result = await env.DB.prepare(
    `UPDATE expert_requests
        SET calcom_booking_uid = ?, scheduled_at = ?, booking_status = ?
      WHERE id = ?`,
  )
    .bind(args.bookingUid, args.scheduledAt, args.status, args.expertRequestId)
    .run();

  return { changed: (result.meta?.changes ?? 0) > 0 };
}

/**
 * Resolve an expert_requests row by its cal.com booking uid (EBATT-283).
 *
 * Tenant-agnostic by design: the cal.com webhook has no session, so it resolves
 * by the globally-unique booking uid and returns tenant_id for any downstream
 * use. Used as the fallback when a reschedule/cancel event carries no metadata.
 */
export async function findExpertRequestByBookingUid(
  env: CloudflareEnv,
  bookingUid: string,
): Promise<{ id: string; tenant_id: string } | null> {
  const row = await env.DB.prepare(
    `SELECT id, tenant_id
       FROM expert_requests
      WHERE calcom_booking_uid = ?
      LIMIT 1`,
  )
    .bind(bookingUid)
    .first<{ id: string; tenant_id: string }>();

  return row ?? null;
}

/** Sprint-5 hook: list latest issued EXPERT_ADVICE docs for a project context. */
export async function listExpertAdviceForProject(
  db: D1Database,
  tenantId: string,
  projectContextId: string,
): Promise<Array<{ id: string; doc_number: string; current_status: string; created_at: number }>> {
  const result = await db
    .prepare(
      `SELECT id, doc_number, current_status, created_at
         FROM doc_register
        WHERE tenant_id = ?
          AND project_id = ?
          AND doc_type = 'EXPERT_ADVICE'
          AND current_status = 'S3'
        ORDER BY created_at DESC
        LIMIT 3`,
    )
    .bind(tenantId, projectContextId)
    .all<{ id: string; doc_number: string; current_status: string; created_at: number }>();

  return result.results ?? [];
}

/**
 * Sprint-5 AI deference helper: for each of the latest answered EXPERT_ADVICE
 * docs on a project, return a truncated cleartext summary suitable for
 * injection into the system prompt.
 *
 * Architectural deviation from SPEC §2.6: the spec calls for R2 fetch + PDF
 * text extraction. PDF text extraction is unviable in Cloudflare Workers
 * (pdfjs is too large; pdf-parse pulls Node fs). The cleartext markdown the
 * PDF was rendered from lives in messages.body for the EXPERT_CONSULT thread
 * (inserted by the Sprint-3 reply route). We read that directly via a 3-table
 * join — same content, no PDF parsing.
 */
export async function listExpertAdviceSummaries(
  db: D1Database,
  tenantId: string,
  projectContextId: string,
): Promise<Array<{ docRegisterId: string; docNumber: string; answeredAt: number; summaryText: string }>> {
  const result = await db
    .prepare(
      `SELECT dr.id AS doc_register_id, dr.doc_number, m.body AS reply_body, er.answered_at
         FROM doc_register dr
         JOIN expert_requests er ON er.doc_register_id = dr.id
         JOIN messages m ON m.thread_id = er.thread_id AND m.direction = 'OUTBOUND'
        WHERE dr.tenant_id = ?
          AND dr.project_id = ?
          AND dr.doc_type = 'EXPERT_ADVICE'
          AND dr.current_status = 'S3'
          AND er.status = 'answered'
        ORDER BY er.answered_at DESC
        LIMIT 3`,
    )
    .bind(tenantId, projectContextId)
    .all<{ doc_register_id: string; doc_number: string; reply_body: string; answered_at: number }>();

  return (result.results ?? []).map((row) => ({
    docRegisterId: row.doc_register_id,
    docNumber: row.doc_number,
    answeredAt: row.answered_at,
    summaryText: truncateToTokens(row.reply_body, 200),
  }));
}

/**
 * Truncate text to a rough token budget using the codebase's 4-chars-per-token
 * heuristic (see src/lib/ai/context-pruner.ts for the same pattern). Strips
 * leading/trailing whitespace before measuring; appends '…' if cut.
 */
function truncateToTokens(text: string, maxTokens: number): string {
  const trimmed = (text ?? '').trim();
  const maxChars = maxTokens * 4;
  if (trimmed.length <= maxChars) return trimmed;
  return trimmed.slice(0, maxChars) + '…';
}

/**
 * Admin oversight list query (EBATT-286 / P03) — read-only.
 *
 * One admin-list row: lifecycle + credit/timestamp fields plus joined asker
 * email, assigned-expert email, and project identity. The full question_body is
 * selected here but excerpted by the route (kept out of the admin list payload
 * — same convention as shapeQueueEntry in the expert-queue route).
 */
export interface AdminExpertRequestRow {
  id: string;
  status: ExpertRequestStatus;
  question_body: string;
  credits_charged: number;
  submitted_at: number;
  claimed_at: number | null;
  answered_at: number | null;
  cancelled_at: number | null;
  scheduled_at: number | null;
  booking_status: BookingStatus | null;
  expert_user_id: string | null;
  asker_email: string | null; // LEFT JOIN users u  ON u.id  = er.user_id
  expert_email: string | null; // LEFT JOIN users xu ON xu.id = er.expert_user_id
  project_context_id: string;
  project_name: string | null; // LEFT JOIN project_contexts pc ON pc.id = er.project_context_id
  project_code: string | null;
}

export interface AdminExpertRequestFilters {
  /** Optional exact-match status filter; ignored when absent or invalid. */
  status?: ExpertRequestStatus;
}

export interface PaginatedAdminExpertRequests {
  requests: AdminExpertRequestRow[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

/**
 * Tenant-scoped, paginated, status-filterable list of expert requests for the
 * /admin-13 oversight tab. Read-only — no writes. Tenant scoping (tenant_id in
 * every WHERE clause, NFR-sec-3) ensures an admin sees only their own tenant's
 * requests, never cross-tenant. The asker/expert emails and project identity
 * come from LEFT JOINs in the single page query (no N+1) — the joins mirror
 * src/app/api/v1/expert-queue/route.ts.
 */
export async function listAllExpertRequests(
  db: D1Database,
  tenantId: string,
  page: number,
  pageSize: number,
  filters: AdminExpertRequestFilters = {},
): Promise<PaginatedAdminExpertRequests> {
  const statusClause = filters.status ? ' AND er.status = ?' : '';
  const countBinds: unknown[] = filters.status ? [tenantId, filters.status] : [tenantId];

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS count FROM expert_requests er WHERE er.tenant_id = ?${statusClause}`)
    .bind(...countBinds)
    .first<{ count: number }>();
  const total = countRow?.count ?? 0;
  const totalPages = Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;

  const result = await db
    .prepare(
      `SELECT er.id, er.status, er.question_body, er.credits_charged,
              er.submitted_at, er.claimed_at, er.answered_at, er.cancelled_at,
              er.scheduled_at, er.booking_status, er.expert_user_id,
              er.project_context_id,
              u.email  AS asker_email,
              xu.email AS expert_email,
              pc.name AS project_name, pc.project_code AS project_code
         FROM expert_requests er
         LEFT JOIN users u  ON u.id  = er.user_id
         LEFT JOIN users xu ON xu.id = er.expert_user_id
         LEFT JOIN project_contexts pc ON pc.id = er.project_context_id
        WHERE er.tenant_id = ?${statusClause}
        ORDER BY er.submitted_at DESC
        LIMIT ? OFFSET ?`,
    )
    .bind(...(filters.status ? [tenantId, filters.status, pageSize, offset] : [tenantId, pageSize, offset]))
    .all<AdminExpertRequestRow>();

  return {
    requests: result.results ?? [],
    pagination: { page, pageSize, total, totalPages },
  };
}
