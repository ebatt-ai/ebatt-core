/**
 * EBATT-898 Sprint 2 — names and insert helpers for the migrations-built deletion
 * fixture. Split out of `fixture.ts` (the Sprint 1 reviewer's 300-line finding) by a
 * pure move: no seed value or SQL changed.
 */
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { run } from "./schema";

export const TARGET = "u_ad_target";
export const OTHER = "u_ad_other";
export const BUSINESS_PROJECT = "pc_ad_business";
export const SEALED_PROJECT = "pc_ad_sealed";

export const P = "org_u_u_ad_target";
export const O_PERSONAL = "org_u_u_ad_other";
export const B = "org_ad_business";
export const VENDOR = "org_ad_vendor";

export const W = "pw_ad_target";
export const L = "wf_ad_target";
export const LEGACY_PROJECT = "proj_ad_target";

export const insertUser = (
  sqlite: SqliteDb, id: string, email: string, first: string,
): void => {
  run(
    sqlite,
    `INSERT INTO users (id, email, email_domain, domain_type, role, account_status,
       first_name, last_name, company_name, signup_ip, last_login_ip,
       verification_token, verification_expires, created_at)
     VALUES (?1, ?2, 'example.test', 'business', 'user', 'active',
       ?3, 'Person', 'Company', '203.0.113.10', '203.0.113.11',
       ?4, '2030-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    id, email, first, `tok_${id}`,
  );
};

export const insertOrg = (
  sqlite: SqliteDb, id: string, slug: string, kind: string, name: string,
  personalUserId: string | null = null,
): void => {
  run(
    sqlite,
    "INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES (?1, ?2, ?3, ?4, ?5)",
    id, slug, kind, name, personalUserId,
  );
};

export const insertMembership = (
  sqlite: SqliteDb, userId: string, orgId: string, role: string, source: string,
): void => {
  run(
    sqlite,
    "INSERT INTO memberships (user_id, org_id, role, source) VALUES (?1, ?2, ?3, ?4)",
    userId, orgId, role, source,
  );
};

export const insertProject = (
  sqlite: SqliteDb, id: string, orgId: string | null, userId: string, name: string,
): void => {
  run(
    sqlite,
    "INSERT INTO project_contexts (id, user_id, name, org_id) VALUES (?1, ?2, ?3, ?4)",
    id, userId, name, orgId,
  );
};

export const insertLegacy = (
  sqlite: SqliteDb, userId: string, projectWorkflow: string, workflow: string,
  project: string,
): void => {
  run(sqlite, "INSERT INTO projects (id, user_id, name) VALUES (?1, ?2, 'Legacy project')", project, userId);
  run(sqlite, "INSERT INTO project_workflows (id, user_id) VALUES (?1, ?2)", projectWorkflow, userId);
  run(
    sqlite,
    "INSERT INTO workflows (id, project_id, user_id) VALUES (?1, ?2, ?3)",
    workflow, project, userId,
  );
  run(
    sqlite,
    "INSERT INTO approvals (id, workflow_id, phase, requested_by) VALUES (?1, ?2, 'load-profile', ?3)",
    `appr_${userId}`, workflow, userId,
  );
  run(
    sqlite,
    `INSERT INTO phase_history (workflow_id, phase, from_status, to_status, actor)
     VALUES (?1, 'load-profile', 'pending', 'approved', ?2)`,
    workflow, userId,
  );
  run(
    sqlite,
    "INSERT INTO design_results (workflow_id, phase, result_json) VALUES (?1, 'load-profile', '{}')",
    workflow,
  );
  run(
    sqlite,
    `INSERT INTO package_jobs (id, project_id, package_type, created_by)
     VALUES (?1, ?2, 'FULL_PROJECT', ?3)`,
    `pj_${userId}`, projectWorkflow, userId,
  );
};
