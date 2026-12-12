/**
 * Issue-promote primitive (EBATT-217 Sprint 2 Phase 1).
 *
 * Promotes a doc from a draft/intermediate status (S0/S1/S2) to S3 "Issued
 * for Construction" in a single D1 batch: UPDATE doc_register, UPDATE the
 * HEAD doc_versions row, and append a STATUS_CHANGED event to the ledger.
 *
 * Distinct from `transitionDocStatus` in queries.ts:
 *   - The general transition helper enforces `VALID_TRANSITIONS`
 *     (S0→S1, S1→{S0,S2}, S2→{S1,S3}, S3→S4, ...). This blocks a
 *     direct S0→S3 jump, which is a legitimate flow for "draft is
 *     ready — issue for construction straight to suppliers."
 *   - Issue-promote allows S0/S1/S2 → S3 but refuses any other source
 *     status (returns `already_s3_or_higher` for S3/S4/S5).
 *
 * Concurrency (EBATT-219 Sprint 1, FR-atomic-1): the S3 promotion is gated
 * by a single atomic `UPDATE doc_register ... WHERE current_status IN
 * ('S0','S1','S2')`. Only one of two concurrent promotes wins the UPDATE
 * (`meta.changes === 1`); the loser sees `meta.changes === 0`, writes nothing,
 * and returns `already_s3_or_higher`. The winner then runs a 2-statement
 * `db.batch([...])` (doc_versions UPDATE + revision_events INSERT). This closes
 * the prior read-then-batch race that could bifurcate the event hash chain.
 * Event ledger hash chain is preserved via `getLatestEventHash` +
 * `computeEventHash`.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import { computeEventHash, getLatestEventHash } from './event-ledger';
import type { DocStatus, EventType } from './types';

/** Statuses from which a document may be promoted to S3. */
const PROMOTABLE_STATUSES: readonly DocStatus[] = ['S0', 'S1', 'S2'] as const;

export interface IssuePromoteParams {
  db: D1Database;
  tenantId: string;
  projectId: string;
  docId: string;
  actorId: string;
}

export type IssuePromoteResult =
  | {
      success: true;
      fromStatus: DocStatus;
      toStatus: 'S3';
      currentRev: number;
    }
  | {
      success: false;
      error:
        | 'doc_not_found'
        | 'already_s3_or_higher'
        | 'wrong_status';
      currentStatus?: DocStatus;
    };

interface DocHeadRow {
  current_status: string;
  current_rev: number;
}

/**
 * Promote the given doc to S3. Idempotency is NOT built in — repeat calls
 * on an already-S3 doc return `{success:false, error:'already_s3_or_higher'}`
 * so route handlers can surface a 409 envelope per spec §5 Sprint 2.
 */
export async function promoteToIssued(
  p: IssuePromoteParams,
): Promise<IssuePromoteResult> {
  // Pre-read the head to capture the original status + rev for the audit
  // payload. This read is NOT the race guard — the atomic UPDATE below is.
  const head = await p.db
    .prepare(
      `SELECT current_status, current_rev
         FROM doc_register
        WHERE tenant_id = ? AND id = ? AND project_id = ?`,
    )
    .bind(p.tenantId, p.docId, p.projectId)
    .first<DocHeadRow>();

  if (!head) {
    return { success: false, error: 'doc_not_found' };
  }

  const currentStatus = head.current_status as DocStatus;
  if (currentStatus === 'S3' || currentStatus === 'S4' || currentStatus === 'S5') {
    return {
      success: false,
      error: 'already_s3_or_higher',
      currentStatus,
    };
  }
  if (!PROMOTABLE_STATUSES.includes(currentStatus)) {
    return {
      success: false,
      error: 'wrong_status',
      currentStatus,
    };
  }

  // Atomic race gate: a single UPDATE that only matches a promotable head.
  // Exactly one concurrent promote can flip S0/S1/S2 → S3, yielding
  // meta.changes === 1; any other concurrent caller gets meta.changes === 0.
  const updateResult = await p.db
    .prepare(
      `UPDATE doc_register
          SET current_status = 'S3', updated_at = unixepoch()
        WHERE tenant_id = ? AND id = ? AND project_id = ?
          AND current_status IN ('S0','S1','S2')`,
    )
    .bind(p.tenantId, p.docId, p.projectId)
    .run();

  if ((updateResult.meta?.changes ?? 0) === 0) {
    // We did not win the UPDATE. Disambiguate via a read-back: the doc may
    // have been deleted, or another promote raced ahead of us to S3+.
    const exists = await p.db
      .prepare(
        `SELECT current_status, current_rev
           FROM doc_register
          WHERE tenant_id = ? AND id = ? AND project_id = ?`,
      )
      .bind(p.tenantId, p.docId, p.projectId)
      .first<DocHeadRow>();

    if (!exists) {
      return { success: false, error: 'doc_not_found' };
    }
    const status = exists.current_status as DocStatus;
    if (status === 'S3' || status === 'S4' || status === 'S5') {
      return { success: false, error: 'already_s3_or_higher', currentStatus: status };
    }
    return { success: false, error: 'wrong_status', currentStatus: status };
  }

  // meta.changes === 1 — we won the race. doc_register is now S3; the
  // remaining 2-statement batch finishes the HEAD version + the audit event.
  const prevEventHash = await getLatestEventHash(p.db, p.projectId);
  const eventId = crypto.randomUUID();
  const eventType: EventType = 'STATUS_CHANGED';
  const payload = JSON.stringify({
    from: currentStatus,
    to: 'S3',
    rev: head.current_rev,
  });
  const eventHash = await computeEventHash(prevEventHash, payload);

  await p.db.batch([
    p.db
      .prepare(
        `UPDATE doc_versions
            SET status = 'S3'
          WHERE tenant_id = ? AND doc_id = ? AND rev_number = ?`,
      )
      .bind(p.tenantId, p.docId, head.current_rev),
    p.db
      .prepare(
        `INSERT INTO revision_events
           (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        eventId,
        p.tenantId,
        p.projectId,
        p.docId,
        eventType,
        payload,
        p.actorId,
        eventHash,
        prevEventHash,
      ),
  ]);

  return {
    success: true,
    fromStatus: currentStatus,
    toStatus: 'S3',
    currentRev: head.current_rev,
  };
}
