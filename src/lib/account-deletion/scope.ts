// EBATT-889 AD_S1 (Sprint 2) — read-only account lookup and deletion scope (P/S/W/L).
// Nothing here writes: it resolves one account from an email and computes the ids
// the later counts and the execute digest partition on.
import type { D1Database } from "@/lib/cloudflare-types";
import type { UserRole } from "@/lib/auth/types";
import { personalOrgId } from "@/lib/data/project-scope";
import type { DeletionScope, TargetAccount } from "./types";

export type AccountLookup =
  | { kind: "found"; account: TargetAccount }
  | { kind: "not_found" }
  | { kind: "ambiguous" };

/** `lower(email)` matches case-variant duplicates (the BINARY-collated UNIQUE permits them). */
const LOOKUP_SQL =
  "SELECT id, role, created_at, account_status FROM users WHERE lower(email) = ?1 LIMIT 2";

/**
 * Resolves exactly one account from an operator-supplied email. The returned
 * `TargetAccount` deliberately carries no email: no personal data leaves the module.
 */
export async function findAccountByEmail(db: D1Database, email: string): Promise<AccountLookup> {
  const needle = email.trim().toLowerCase();
  const result = await db
    .prepare(LOOKUP_SQL)
    .bind(needle)
    .all<{ id: string; role: UserRole; created_at: string | null; account_status: string | null }>();
  const rows = result.results ?? [];
  if (rows.length === 0) return { kind: "not_found" };
  if (rows.length >= 2) return { kind: "ambiguous" };
  const row = rows[0];
  return {
    kind: "found",
    account: {
      id: row.id,
      role: row.role,
      createdAt: row.created_at,
      status: row.account_status ?? "active",
    },
  };
}

/**
 * The sealed personal projects of the target (S): projects in the personal org, or
 * legacy projects with no org owned by the target, that no guest-facing record reaches.
 * The `qr.org_id` predicate is required by scripts/org-scope-guard.ts and keeps every
 * in-org (and legacy NULL-org) quote request in the "in trade" set.
 * Binds: ?1 = personal org id P, ?2 = user id U.
 */
export const SEALED_PROJECTS_SQL = `SELECT pc.id
  FROM project_contexts pc
 WHERE (pc.org_id = ?1 OR (pc.org_id IS NULL AND pc.user_id = ?2))
   AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.project_id = pc.id)
   AND NOT EXISTS (SELECT 1 FROM transmittals tr WHERE tr.project_id = pc.id)
   AND NOT EXISTS (SELECT 1 FROM rfis r WHERE r.project_id = pc.id)
   AND NOT EXISTS (SELECT 1 FROM expert_requests er WHERE er.project_context_id = pc.id)
   AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.project_id = pc.id)
   AND NOT EXISTS (SELECT 1 FROM design_review_orders dro WHERE dro.project_context_id = pc.id)
   AND NOT EXISTS (
     SELECT 1 FROM quote_requests qr
      WHERE qr.project_id = pc.id
        AND (qr.org_id = ?1 OR qr.org_id IS NULL)
        AND NOT (qr.status = 'draft'
                 AND NOT EXISTS (SELECT 1 FROM quote_request_manufacturers m WHERE m.quote_request_id = qr.id)
                 AND NOT EXISTS (SELECT 1 FROM quote_responses rr WHERE rr.quote_request_id = qr.id)
                 AND NOT EXISTS (SELECT 1 FROM rfq_invitations ri WHERE ri.rfq_id = qr.id)
                 AND NOT EXISTS (SELECT 1 FROM rfq_schedule_documents sd WHERE sd.quote_request_id = qr.id)
                 AND NOT EXISTS (SELECT 1 FROM quotes q2 WHERE q2.rfq_id = qr.id)))
 ORDER BY pc.id`;

const PROJECT_WORKFLOWS_SQL = "SELECT id FROM project_workflows WHERE user_id = ?1 ORDER BY id";
const WORKFLOWS_SQL = "SELECT id FROM workflows WHERE user_id = ?1 ORDER BY id";

type IdRow = { id: string };
type IdResult = { results?: IdRow[] };

const ids = (result?: IdResult): string[] => (result?.results ?? []).map((row) => row.id);

/**
 * Computes P, S, W and L in one `db.batch` so the three reads share a snapshot.
 * W = `project_workflows.id`; L = `workflows.id` (the legacy instances).
 */
export async function computeScope(db: D1Database, userId: string): Promise<DeletionScope> {
  const personalOrg = personalOrgId(userId);
  const [sealed, projectWorkflows, workflows] = await db.batch<IdRow[]>([
    db.prepare(SEALED_PROJECTS_SQL).bind(personalOrg, userId),
    db.prepare(PROJECT_WORKFLOWS_SQL).bind(userId),
    db.prepare(WORKFLOWS_SQL).bind(userId),
  ]);
  return {
    userId,
    personalOrgId: personalOrg,
    sealedProjectIds: ids(sealed),
    legacyWorkflowIds: ids(projectWorkflows),
    legacyInstanceIds: ids(workflows),
  };
}
