/**
 * EBATT-220 Sprint 6 — daily NO_RESPONSE transmittal sweep cron.
 *
 * Marks transmittals as superseded when:
 *   - superseded_at IS NULL (not already swept), AND
 *   - issued_at < now - cutoffDays * 86400, AND
 *   - no recipient has actively responded (no transmittal_acks row with
 *     ack_status IN ('ACKED','REJECTED') for any of its recipients).
 *
 * Spec deviation (planner-documented): the EBATT-220 spec wrote
 * `WHERE ack_status='NO_RESPONSE' AND created_at < ?` — but neither
 * column exists on `transmittals`. `ack_status` lives per-recipient on
 * `transmittal_acks`; the temporal column is `issued_at`. The active-
 * response predicate uses the same COALESCE(a.ack_status,'PENDING')
 * pattern as recomputeTransmittalAutoAdvance (src/lib/comms/auto-advance.ts).
 *
 * Idempotency: the `superseded_at IS NULL` filter makes repeat invocations
 * a no-op once a transmittal has been superseded.
 */
import type { D1Database } from '@/lib/cloudflare-types';

export interface SweepResult {
  scannedAt: number;
  swept: number;
  cutoffEpoch: number;
}

const DEFAULT_CUTOFF_DAYS = 30;

/**
 * Marks NO_RESPONSE transmittals older than `cutoffDays` as superseded.
 * Runs as a single UPDATE statement; D1 reports affected row count via
 * `meta.changes`, which we surface as `swept`.
 */
export async function sweepNoResponseTransmittals(
  db: D1Database,
  cutoffDays: number = DEFAULT_CUTOFF_DAYS,
): Promise<SweepResult> {
  const scannedAt = Math.floor(Date.now() / 1000);
  const cutoffEpoch = scannedAt - cutoffDays * 86400;

  const result = await db
    .prepare(
      `UPDATE transmittals
          SET superseded_at = unixepoch()
        WHERE superseded_at IS NULL
          AND issued_at < ?
          AND NOT EXISTS (
            SELECT 1
              FROM transmittal_recipients r
              LEFT JOIN transmittal_acks a ON a.recipient_id = r.id
             WHERE r.transmittal_id = transmittals.id
               AND COALESCE(a.ack_status, 'PENDING') IN ('ACKED','REJECTED')
          )`,
    )
    .bind(cutoffEpoch)
    .run();

  const swept = result.meta?.changes ?? 0;

  return { scannedAt, swept, cutoffEpoch };
}
