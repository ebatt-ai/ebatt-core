// EBATT-898 AD_S2 (Sprint 1) — the delete-side statements of execute (plan steps 2–6).
// Every `sql` is one static string literal with numbered binds; the org predicate is
// written inline so scripts/org-scope-guard.ts reads it, and no account email is bound.
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { withdrawalStatements, type WithdrawTarget } from "@/lib/interviews/withdrawal";
import type { InterviewRespondentStatus } from "@/lib/interviews/vocab";
import { maxCountParam } from "./preview";
import type { ActionSpec, DeletionScope } from "./types";

export interface InterviewTarget extends WithdrawTarget { artefactIds: string[] }

/** `[U, P, S, W, L, D]`; each statement binds the prefix its SQL references. */
export function actionBindValues(scope: DeletionScope, deletionId: string): unknown[] {
  return [
    scope.userId, scope.personalOrgId, JSON.stringify(scope.sealedProjectIds),
    JSON.stringify(scope.legacyWorkflowIds), JSON.stringify(scope.legacyInstanceIds), deletionId,
  ];
}

export function bindActions(
  db: D1Database, specs: readonly ActionSpec[], values: unknown[],
): D1PreparedStatement[] {
  return specs.map((spec) => db.prepare(spec.sql).bind(...values.slice(0, maxCountParam(spec.sql))));
}

const RESPONDENTS_SQL =
  "SELECT id, invitation_id, status FROM interview_respondents WHERE user_id = ?1 ORDER BY id";
const ARTEFACTS_SQL = `SELECT id, respondent_id FROM interview_artefacts
 WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE user_id = ?1) ORDER BY id`;

/** Step 2a: before the withdrawal nulls a respondent's user_id (withdrawal.ts:65-66). The last
 *  clause skips rows already erased, so a re-run writes nothing (updated_at included). */
export const ERASE_INVITATIONS_SQL = `UPDATE interview_invitations
   SET email = NULL, person_name = NULL, organisation_name = NULL,
       status = CASE WHEN status = 'sent' THEN 'withdrawn' ELSE status END,
       updated_at = datetime('now')
 WHERE (id IN (SELECT invitation_id FROM interview_respondents
                WHERE user_id = ?1 AND invitation_id IS NOT NULL)
        OR lower(email) = lower((SELECT email FROM users WHERE id = ?1)))
   AND (email IS NOT NULL OR person_name IS NOT NULL OR organisation_name IS NOT NULL
        OR status = 'sent')`;

/** U's respondents and every artefact id of each, read in one batch before execute's batch. */
export async function loadInterviewTargets(
  db: D1Database, userId: string,
): Promise<InterviewTarget[]> {
  type Row = { id: string; invitation_id: string | null; status: string; respondent_id: string };
  const [respondents, artefacts] = await db.batch<Row[]>([
    db.prepare(RESPONDENTS_SQL).bind(userId),
    db.prepare(ARTEFACTS_SQL).bind(userId),
  ]);
  const byRespondent = new Map<string, string[]>();
  for (const row of artefacts?.results ?? []) {
    byRespondent.set(row.respondent_id, [...(byRespondent.get(row.respondent_id) ?? []), row.id]);
  }
  return (respondents?.results ?? []).map((row) => ({
    id: row.id,
    invitationId: row.invitation_id ?? null,
    status: row.status as InterviewRespondentStatus,
    artefactIds: byRespondent.get(row.id) ?? [],
  }));
}

/** Step 2: the invitation erase, then each respondent's withdrawal deleting every artefact row. */
export function interviewStatements(
  db: D1Database, userId: string, targets: readonly InterviewTarget[],
): D1PreparedStatement[] {
  return [
    db.prepare(ERASE_INVITATIONS_SQL).bind(userId),
    ...targets.flatMap((target) => withdrawalStatements(db, target, target.artefactIds)),
  ];
}

/** Steps 3–6 in the spec table order: children before parents, detach updates before the
 *  project-workflow delete, and `memberships` left to `MEMBERSHIPS_ACTION` so #21/#22 still
 *  resolve the kept rows of U's business organisations. */
export const DELETE_ACTIONS: readonly ActionSpec[] = [
  { table: "ai_message_feedback", step: 3, sql: "DELETE FROM ai_message_feedback WHERE user_id = ?1 OR thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_messages", step: 3, sql: "DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_thread_checkpoints", step: 3, sql: "DELETE FROM ai_thread_checkpoints WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_threads", step: 3, sql: "DELETE FROM ai_threads WHERE user_id = ?1" },
  { table: "design_package_items", step: 4, sql: "DELETE FROM design_package_items WHERE package_id IN (SELECT dp.id FROM design_packages dp WHERE dp.project_id IN (SELECT value FROM json_each(?3))) OR doc_id IN (SELECT dr.id FROM doc_register dr WHERE dr.project_id IN (SELECT value FROM json_each(?3)) AND (dr.org_id = ?2 OR dr.org_id IS NULL))" },
  { table: "design_packages", step: 4, sql: "DELETE FROM design_packages WHERE project_id IN (SELECT value FROM json_each(?3))" },
  { table: "project_knowledge", step: 4, sql: "DELETE FROM project_knowledge WHERE project_id IN (SELECT value FROM json_each(?3))" },
  { table: "revision_events", step: 4, sql: "DELETE FROM revision_events WHERE project_id IN (SELECT value FROM json_each(?3))" },
  { table: "doc_versions", step: 4, sql: "DELETE FROM doc_versions WHERE doc_id IN (SELECT dr.id FROM doc_register dr WHERE dr.project_id IN (SELECT value FROM json_each(?3)) AND (dr.org_id = ?2 OR dr.org_id IS NULL))" },
  { table: "doc_register", step: 4, sql: "DELETE FROM doc_register WHERE doc_register.project_id IN (SELECT value FROM json_each(?3)) AND (doc_register.org_id = ?2 OR doc_register.org_id IS NULL)" },
  { table: "project_document_page_texts", step: 4, sql: "DELETE FROM project_document_page_texts WHERE upload_id IN (SELECT pdu.id FROM project_document_uploads pdu WHERE pdu.user_id = ?1 AND (COALESCE(pdu.project_id IN (SELECT value FROM json_each(?3)), 0) OR (pdu.project_id IS NULL AND (pdu.org_id = ?2 OR pdu.org_id IS NULL))))" },
  { table: "project_document_uploads", step: 4, sql: "DELETE FROM project_document_uploads WHERE project_document_uploads.user_id = ?1 AND (COALESCE(project_document_uploads.project_id IN (SELECT value FROM json_each(?3)), 0) OR (project_document_uploads.project_id IS NULL AND (project_document_uploads.org_id = ?2 OR project_document_uploads.org_id IS NULL)))" },
  { table: "hybrid_simulations", step: 4, sql: "DELETE FROM hybrid_simulations WHERE hybrid_simulations.user_id = ?1 AND (COALESCE(hybrid_simulations.project_context_id IN (SELECT value FROM json_each(?3)), 0) OR (hybrid_simulations.project_context_id IS NULL AND (hybrid_simulations.org_id = ?2 OR hybrid_simulations.org_id IS NULL)))" },
  { table: "user_batteries", step: 4, sql: "DELETE FROM user_batteries WHERE user_batteries.user_id = ?1 AND user_batteries.org_id = ?2" },
  { table: "quote_requests", step: 4, sql: "DELETE FROM quote_requests WHERE quote_requests.user_id = ?1 AND quote_requests.project_id IN (SELECT value FROM json_each(?3)) AND (quote_requests.org_id = ?2 OR quote_requests.org_id IS NULL)" },
  { table: "package_purchases", step: 4, sql: "UPDATE package_purchases SET project_id = NULL WHERE user_id = ?1 AND project_id IN (SELECT value FROM json_each(?3))" },
  { table: "package_jobs", step: 4, sql: "DELETE FROM package_jobs WHERE project_id IN (SELECT value FROM json_each(?3)) OR project_id IN (SELECT value FROM json_each(?4))" },
  { table: "project_contexts", step: 4, sql: "DELETE FROM project_contexts WHERE project_contexts.id IN (SELECT value FROM json_each(?3)) AND (project_contexts.org_id = ?2 OR project_contexts.org_id IS NULL)" },
  { table: "approvals", step: 5, sql: "DELETE FROM approvals WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  { table: "phase_history", step: 5, sql: "DELETE FROM phase_history WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  { table: "design_results", step: 5, sql: "DELETE FROM design_results WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  { table: "project_document_uploads", step: 5, sql: "UPDATE project_document_uploads SET workflow_id = NULL WHERE project_document_uploads.workflow_id IN (SELECT value FROM json_each(?4)) AND (project_document_uploads.org_id = ?2 OR project_document_uploads.org_id IS NULL OR project_document_uploads.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))" },
  { table: "hybrid_simulations", step: 5, sql: "UPDATE hybrid_simulations SET project_workflow_id = NULL WHERE hybrid_simulations.project_workflow_id IN (SELECT value FROM json_each(?4)) AND (hybrid_simulations.org_id = ?2 OR hybrid_simulations.org_id IS NULL OR hybrid_simulations.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))" },
  { table: "workflows", step: 5, sql: "DELETE FROM workflows WHERE user_id = ?1" },
  { table: "projects", step: 5, sql: "DELETE FROM projects WHERE user_id = ?1" },
  { table: "project_workflows", step: 5, sql: "DELETE FROM project_workflows WHERE user_id = ?1" },
  { table: "api_keys", step: 6, sql: "DELETE FROM api_keys WHERE user_id = ?1" },
  { table: "api_usage_logs", step: 6, sql: "DELETE FROM api_usage_logs WHERE user_id = ?1" },
  { table: "user_sessions", step: 6, sql: "DELETE FROM user_sessions WHERE user_id = ?1" },
  { table: "testimonials", step: 6, sql: "DELETE FROM testimonials WHERE user_id = ?1" },
  { table: "org_invitations", step: 6, sql: "DELETE FROM org_invitations WHERE lower(email) = lower((SELECT email FROM users WHERE id = ?1))" },
  { table: "user_datasheet_extractions", step: 6, sql: "DELETE FROM user_datasheet_extractions WHERE user_id = ?1" },
];

/** Step 6, deferred to after the step 7/8 statements so #21/#22 can still read memberships. */
export const MEMBERSHIPS_ACTION: ActionSpec = {
  table: "memberships", step: 6, sql: "DELETE FROM memberships WHERE user_id = ?1",
};
