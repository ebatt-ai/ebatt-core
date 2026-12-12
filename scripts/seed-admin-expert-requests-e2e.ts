/**
 * Seed for the EBATT-286 §8.A runtime-acceptance e2e (Sprint 4).
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the minimal
 * fixture the read-only admin oversight route needs, so a browser-free GET probe
 * (`scripts/verify-admin-expert-requests-runtime.ts`) can drive
 * `GET /api/v1/admin/expert-requests` against a REAL Workers runtime and capture
 * a real 200 for an admin (the disproof of the drawings-500 / live-Worker 500
 * class). NO live cloud credentials are required: sessions are opaque DB-backed
 * tokens (`src/lib/auth/session.ts`), so we forge valid sessions by direct INSERT.
 *
 * Strict subset of `scripts/seed-expert-reply-e2e.ts`: the admin list query reads
 * only `er.*`, `users.email`, and `project_contexts.{name,project_code}`. It never
 * touches `doc_register` (both seeded requests carry `doc_register_id = NULL`), and
 * the session-resolution path (`getSession`) SELECTs `email/first_name/last_name/
 * company_name` but NOT `users.name`. So this seed needs NEITHER the
 * `doc_register.doc_type` CHECK rebuild NOR the `users.name` drift compensation the
 * reply seed carried until EBATT-495 Sprint 2 removed it (no CI seed adds that
 * column now). Pure inserts after an idempotent cleanup.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first):
 *   - tenant 'ebatt' (INSERT OR IGNORE; FK target of expert_requests)
 *   - an admin user (role 'admin') + a forged admin user_sessions row
 *   - a plain user (role 'user', the asker) + a forged user session (403 case)
 *   - one project_contexts row
 *   - two expert_requests rows: one 'pending', one 'answered'
 *     (doc_register_id = NULL; the 'answered' row's expert_user_id = the admin)
 *
 * Usage (Phase 4 / tester):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-admin-expert-requests-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. `wrangler d1 execute DB --local` resolves the binding
 *  to the one local sqlite (keyed by database_id) the preview Worker also reads. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/**
 * Deterministic fixture identifiers. Shared with the runtime probe
 * (`verify-admin-expert-requests-runtime.ts` imports FIXTURE from here), so the
 * probe hard-references the same session ids + asker email with zero drift.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  adminId: "286e0000-0000-4000-8000-000000000001",
  askerId: "286e0000-0000-4000-8000-000000000002",
  projectContextId: "286e0000-0000-4000-8000-000000000003",
  pendingRequestId: "286e0000-0000-4000-8000-000000000004",
  answeredRequestId: "286e0000-0000-4000-8000-000000000005",
  /** Opaque session token for the ADMIN (the 200 case). */
  adminSessionId: "286e0000-0000-4000-8000-000000000006e2e286adminoversightcookie",
  /** Opaque session token for the plain USER (the 403 case). */
  userSessionId: "286e0000-0000-4000-8000-000000000007e2e286plainuser403cookie",
  adminEmail: "e2e-admin@ebatt.ai",
  askerEmail: "e2e-asker@ebatt.ai",
  projectCode: "E2E-286",
  projectName: "EBATT-286 Admin Oversight E2E",
  questionBody:
    "For a 415 VDC UPS battery string sized to IEEE 485, what temperature " +
    "derating applies at a 35 °C cell ambient, and what end-of-life capacity " +
    "margin should we hold for an 8-year design life?",
} as const;

/**
 * Idempotent cleanup of any prior run. Child-first deletes so the batch is
 * FK-safe regardless of enforcement.
 */
function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM expert_requests WHERE id IN ('${f.pendingRequestId}', '${f.answeredRequestId}');
DELETE FROM expert_requests WHERE project_context_id = '${f.projectContextId}';
DELETE FROM user_sessions   WHERE id IN ('${f.adminSessionId}', '${f.userSessionId}');
DELETE FROM project_contexts WHERE id = '${f.projectContextId}';
DELETE FROM users           WHERE id IN ('${f.adminId}', '${f.askerId}');
`.trim();
}

/** The deterministic seed batch. Inserts parent-first (tenants → users →
 *  project_contexts → expert_requests → user_sessions) so every FK resolves
 *  even when enforcement is active (D1 ignores PRAGMA foreign_keys inside a txn). */
function buildSeedSql(f: typeof FIXTURE): string {
  const q = f.questionBody.replace(/'/g, "''");
  return `
PRAGMA foreign_keys = OFF;

-- Tenant (FK target of expert_requests.tenant_id).
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

-- Admin user (the session subject for the 200 case; passes requireRole('admin')).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.adminId}', '${f.adminEmail}', 1, 'ebatt.ai', 'business',
   'Adi', 'Admin', 'active', '${f.tenantId}', 'admin');

-- Plain user (the asker; also the session subject for the 403 case).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.askerId}', '${f.askerEmail}', 1, 'ebatt.ai', 'business',
   'Aski', 'Asker', 'active', '${f.tenantId}', 'user');

-- Project context (joined by the admin list GET for name + project_code).
INSERT INTO project_contexts
  (id, user_id, name, tenant_id, project_code, stage)
VALUES
  ('${f.projectContextId}', '${f.askerId}', '${f.projectName}',
   '${f.tenantId}', '${f.projectCode}', 3);

-- Pending request (doc_register_id NULL; asker = plain user).
INSERT INTO expert_requests
  (id, tenant_id, user_id, project_context_id, status,
   question_body, include_chat_transcript, credits_charged, submitted_at)
VALUES
  ('${f.pendingRequestId}', '${f.tenantId}', '${f.askerId}', '${f.projectContextId}',
   'pending', '${q}', 0, 5, unixepoch());

-- Answered request (doc_register_id NULL; expert_user_id = admin, a valid user).
INSERT INTO expert_requests
  (id, tenant_id, user_id, project_context_id, status,
   question_body, include_chat_transcript, credits_charged, expert_user_id,
   submitted_at, claimed_at, answered_at)
VALUES
  ('${f.answeredRequestId}', '${f.tenantId}', '${f.askerId}', '${f.projectContextId}',
   'answered', '${q}', 0, 5, '${f.adminId}',
   unixepoch() - 86400, unixepoch() - 43200, unixepoch() - 3600);

-- Forged admin session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.adminSessionId}', '${f.adminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- Forged plain-user session (the 403 case).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.userSessionId}', '${f.askerId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-286-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file],
    { stdio: ["ignore", "inherit", "pipe"] },
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-286 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   adminSessionId = ${FIXTURE.adminSessionId} (role=admin)`);
  console.log(`[seed]   userSessionId  = ${FIXTURE.userSessionId} (role=user → 403)`);
  console.log(`[seed]   askerEmail     = ${FIXTURE.askerEmail} (on both seeded requests)`);
  console.log(`[seed]   2 expert_requests: 1 pending + 1 answered, doc_register_id NULL.`);
}

// Run the seed only when invoked directly (tsx), NOT when the probe imports
// FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-admin-expert-requests-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
