/**
 * EBATT-327 S1 / EBATT-545: the stage high-water mark for the server emit paths (RFQ submit,
 * expert request/reply, doc-register upload). Since EBATT-545 (PRD D5) it writes no stage
 * status: statuses are derived on read (stage-backfill.ts).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { WorkflowStage, StageStatus } from './types';

/** User-scoped. Returns false when the row is not found for (id, userId). */
export async function applyStageProgress(
  db: D1Database,
  id: string,
  userId: string,
  input: {
    targetStage?: WorkflowStage;
    /** Ignored (PRD D5, EBATT-545). Kept so the four emit paths compile unchanged. */
    statuses?: Partial<Record<WorkflowStage, StageStatus>>;
  },
): Promise<boolean> {
  const row = await db
    .prepare('SELECT id FROM project_contexts WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<{ id: string }>();
  if (!row) return false;
  // The row exists; with no target the caller's intent is already met.
  if (input.targetStage === undefined) return true;
  await db
    .prepare(
      "UPDATE project_contexts SET stage = MAX(stage, ?), updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(input.targetStage, id, userId)
    .run();
  return true;
}
