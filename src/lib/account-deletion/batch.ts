// EBATT-898 AD_S2 (Sprint 2) — the ordered execute batch (plan steps 1–10).
// One `db.batch` applies every delete, scrub and keep statement and claims the deletion
// row last; D1 rolls the whole batch back on a failed statement, so a partial run cannot happen.
// Step 1 (EBATT-900) queues the R2 keys and prefixes before the rows holding them disappear.
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import {
  DELETE_ACTIONS, MEMBERSHIPS_ACTION, actionBindValues, bindActions, interviewStatements,
  type InterviewTarget,
} from "./actions-delete";
import { KEEP_ACTIONS, USERS_TOMBSTONE } from "./actions-keep";
import { SCRUB_ACTIONS } from "./actions-scrub";
import { collectStatements } from "./r2-collect";
import type { DeletionOverrides, DeletionScope } from "./types";

export interface DeletionBatchInput {
  scope: DeletionScope;
  deletionId: string;
  interviewTargets: readonly InterviewTarget[];
  executedAt: string; // ISO-8601
  overrides: DeletionOverrides; // effective: only those whose refusal held
}
export interface DeletionBatch { statements: D1PreparedStatement[]; claimIndex: number }

/** Step 10. `RETURNING id`, not meta.changes: the call whose batch moved the row gets one row. */
export const MARK_D1_DONE_SQL = `UPDATE account_deletions
   SET status = 'd1_done', executed_at = ?2,
       override_open_order = ?3, override_unspent_credits = ?4
 WHERE id = ?1 AND status = 'previewed'
 RETURNING id`;

/** Plan §5.4 order. Step 1 is the R2 pending rows (EBATT-900); the claim stays last. */
export function buildDeletionBatch(db: D1Database, input: DeletionBatchInput): DeletionBatch {
  const values = actionBindValues(input.scope, input.deletionId);
  const statements = [
    ...collectStatements(db, input.scope, input.deletionId), // 1
    ...interviewStatements(db, input.scope.userId, input.interviewTargets), // 2
    ...bindActions(db, DELETE_ACTIONS, values), // 3-6
    ...bindActions(db, SCRUB_ACTIONS, values), // 7
    ...bindActions(db, KEEP_ACTIONS, values), // 8
    ...bindActions(db, [MEMBERSHIPS_ACTION, USERS_TOMBSTONE], values), // 6 (deferred, §2.4), 9
    db.prepare(MARK_D1_DONE_SQL).bind(
      input.deletionId, input.executedAt,
      input.overrides.openOrder ? 1 : 0, input.overrides.unspentCredits ? 1 : 0,
    ), // 10
  ];
  return { statements, claimIndex: statements.length - 1 };
}
