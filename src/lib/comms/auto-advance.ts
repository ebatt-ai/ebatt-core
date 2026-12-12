/**
 * Transmittal auto-advance (EBATT-217 Sprint 4).
 *
 * When every recipient on a transmittal has ACKED, every doc referenced by an
 * item with `required_action='APPROVE'` whose current_status is 'S3' is
 * flipped to 'S4' with a hash-chained DOC_APPROVED event appended.
 *
 * Idempotency: the `current_status='S3'` guard makes repeat calls a no-op —
 * the second invocation sees `current_status='S4'` and skips both the UPDATE
 * and the INSERT. REJECTED acks are treated as a halt, not an alternative
 * path (spec §11 item 8).
 *
 * Deviation from parent plan (sub-plan §2): extracted from the ack route so
 * that Sprint 6 (close + audit CSV) has a clean seam for the next event-bus
 * extension and so that the test matrix can exercise the recompute against a
 * synthetic D1 mock without standing up a request. Fallback F-Sprint4-4 covers
 * collapse-back into the route if Reviewer rejects the extraction.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import {
  getLatestEventHash,
  computeEventHash,
} from '@/lib/doc-register/event-ledger';

export interface AutoAdvanceResult {
  advanced: boolean;
  docsAdvanced: string[];
  reason?:
    | 'no_approve_items'
    | 'pending_acks'
    | 'already_s4_or_higher'
    | 'no_match';
}

interface ApproveItemRow {
  id: string;
  version_id: string;
}

interface DocRegisterMeta {
  id: string;
  current_status: string;
  tenant_id: string;
  project_id: string;
}

/**
 * Recompute the S3→S4 auto-advance for a transmittal after an ack lands.
 * Emits one UPDATE + DOC_APPROVED revision_event per doc that flips S3→S4.
 */
export async function recomputeTransmittalAutoAdvance(
  db: D1Database,
  transmittalId: string,
  actorId: string,
): Promise<AutoAdvanceResult> {
  // 1. APPROVE items only.
  const approveItemsResult = await db
    .prepare(
      `SELECT id, version_id FROM transmittal_items
       WHERE transmittal_id = ? AND required_action = 'APPROVE'`,
    )
    .bind(transmittalId)
    .all<ApproveItemRow>();
  const approveItems = approveItemsResult.results ?? [];
  if (approveItems.length === 0) {
    return { advanced: false, docsAdvanced: [], reason: 'no_approve_items' };
  }

  // 2. All recipients must be ACKED. REJECTED counts as a halt.
  const ackStatusResult = await db
    .prepare(
      `SELECT COALESCE(a.ack_status, 'PENDING') AS ack_status
       FROM transmittal_recipients r
       LEFT JOIN transmittal_acks a ON a.recipient_id = r.id
       WHERE r.transmittal_id = ?`,
    )
    .bind(transmittalId)
    .all<{ ack_status: string }>();
  const ackStatuses = ackStatusResult.results ?? [];
  if (ackStatuses.length === 0) {
    return { advanced: false, docsAdvanced: [], reason: 'pending_acks' };
  }
  const allAcked = ackStatuses.every((r) => r.ack_status === 'ACKED');
  if (!allAcked) {
    return { advanced: false, docsAdvanced: [], reason: 'pending_acks' };
  }

  // 3. Resolve doc_id per item via doc_versions. De-duplicate.
  const versionIds = approveItems.map((i) => i.version_id);
  const placeholders = versionIds.map(() => '?').join(',');
  const versionDocsResult = await db
    .prepare(
      `SELECT id, doc_id FROM doc_versions WHERE id IN (${placeholders})`,
    )
    .bind(...versionIds)
    .all<{ id: string; doc_id: string }>();
  const versionDocs = versionDocsResult.results ?? [];
  const docIds = Array.from(new Set(versionDocs.map((v) => v.doc_id)));
  if (docIds.length === 0) {
    return { advanced: false, docsAdvanced: [], reason: 'no_match' };
  }

  // 4. Per doc: if S3, flip S3→S4 + emit DOC_APPROVED event.
  const docsAdvanced: string[] = [];
  let skippedAllAdvanced = true;

  for (const docId of docIds) {
    const docMeta = await db
      .prepare(
        `SELECT id, current_status, tenant_id, project_id
         FROM doc_register WHERE id = ?`,
      )
      .bind(docId)
      .first<DocRegisterMeta>();
    if (!docMeta) continue;
    if (docMeta.current_status !== 'S3') continue;
    skippedAllAdvanced = false;

    const payload = JSON.stringify({
      docId,
      transmittalId,
      fromStatus: 'S3',
      toStatus: 'S4',
    });
    const prevHash = await getLatestEventHash(db, docMeta.project_id);
    const eventHash = await computeEventHash(prevHash, payload);

    await db.batch([
      db
        .prepare(
          `UPDATE doc_register
           SET current_status = 'S4', updated_at = unixepoch()
           WHERE id = ?`,
        )
        .bind(docId),
      db
        .prepare(
          `INSERT INTO revision_events
             (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
           VALUES (?, ?, ?, ?, 'DOC_APPROVED', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          docMeta.tenant_id,
          docMeta.project_id,
          docId,
          payload,
          actorId,
          eventHash,
          prevHash,
        ),
    ]);

    docsAdvanced.push(docId);
  }

  if (docsAdvanced.length === 0 && skippedAllAdvanced) {
    return { advanced: false, docsAdvanced: [], reason: 'already_s4_or_higher' };
  }

  return {
    advanced: docsAdvanced.length > 0,
    docsAdvanced,
  };
}
