/**
 * Seed for the EBATT-288 §8.A runtime-acceptance e2e.
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the minimal
 * fixture the admin role-update route needs, so a browser-free probe
 * (`scripts/verify-admin-role-update-runtime.ts`) can drive
 * `PUT /api/v1/admin/users/{id}/role` body `{"role":"expert"}` against a REAL
 * Workers runtime and capture a real 200 + persisted `role='expert'` for a
 * super_admin (the disproof of the drawings-500 / live-Worker 500 class for the
 * widened request enum), and a 403 for a non-super_admin. NO live cloud
 * credentials are required: sessions are opaque DB-backed tokens
 * (`src/lib/auth/session.ts`), so we forge valid sessions by direct INSERT.
 *
 * Strict subset of `scripts/seed-admin-expert-requests-e2e.ts`: the role-update
 * route reads only `users.*` (via getUserDetail + updateUserRole) and the
 * session-resolution path. It never touches `expert_requests`, `project_contexts`,
 * `doc_register`, or `credits` (getUserDetail's credit aggregate COALESCEs to 0
 * when no rows exist). Pure inserts after an idempotent cleanup.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first):
 *   - tenant 'ebatt' (INSERT OR IGNORE; FK target of users.tenant_id)
 *   - a super_admin user + a forged super_admin user_sessions row (the 200 case)
 *   - an admin user + a forged admin session (the 403 case — admin outranks
 *     expert in the hierarchy but is still denied role assignment)
 *   - a target user (role 'user') that the probe promotes to 'expert'
 *
 * Re-running the seed resets the target back to role='user', so the probe (which
 * mutates the target → 'expert') is repeatable: seed, then probe, every run.
 *
 * Usage (CI / tester):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-admin-role-update-e2e.ts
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
 * (`verify-admin-role-update-runtime.ts` imports FIXTURE from here), so the
 * probe hard-references the same session ids + target id with zero drift.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  superAdminId: "288e0000-0000-4000-8000-000000000001",
  adminId: "288e0000-0000-4000-8000-000000000002",
  targetId: "288e0000-0000-4000-8000-000000000003",
  /** Opaque session token for the SUPER_ADMIN (the 200 case). */
  superAdminSessionId: "288e0000-0000-4000-8000-000000000004e2e288superadmincookie",
  /** Opaque session token for the plain ADMIN (the 403 case). */
  adminSessionId: "288e0000-0000-4000-8000-000000000005e2e288adminforbidcookie",
  superAdminEmail: "e2e-superadmin@ebatt.ai",
  adminEmail: "e2e-admin288@ebatt.ai",
  targetEmail: "e2e-target288@ebatt.ai",
} as const;

/**
 * Idempotent cleanup of any prior run. Sessions first, then users.
 */
function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM user_sessions WHERE id IN ('${f.superAdminSessionId}', '${f.adminSessionId}');
DELETE FROM memberships   WHERE user_id IN ('${f.superAdminId}');
DELETE FROM users         WHERE id IN ('${f.superAdminId}', '${f.adminId}', '${f.targetId}');
`.trim();
}

/** The deterministic seed batch. Inserts parent-first (tenants → users →
 *  user_sessions) so every FK resolves even when enforcement is active. */
function buildSeedSql(f: typeof FIXTURE): string {
  return `
PRAGMA foreign_keys = OFF;

-- Tenant (FK target of users.tenant_id).
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

-- Super_admin user (the session subject for the 200 case; passes requireRole('super_admin')).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.superAdminId}', '${f.superAdminEmail}', 1, 'ebatt.ai', 'business',
   'Supa', 'Admin', 'active', '${f.tenantId}', 'super_admin');

-- EBATT-651 §2: the org_ebatt membership 0086's backfill gives an existing
-- super_admin. Without it the swapped requirePlatformRole guards (role update,
-- /admin-atlas-7) answer 403/404 and legs 0140, 0270, 1410 and 1430 go red.
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${f.superAdminId}', 'org_ebatt', 'owner', 'operator');

-- Admin user (the session subject for the 403 case; admin is NOT allowed to
-- assign roles — only super_admin is).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.adminId}', '${f.adminEmail}', 1, 'ebatt.ai', 'business',
   'Adi', 'Admin', 'active', '${f.tenantId}', 'admin');

-- Target user (role 'user'); the probe promotes this row to 'expert'.
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.targetId}', '${f.targetEmail}', 1, 'ebatt.ai', 'business',
   'Tara', 'Target', 'active', '${f.tenantId}', 'user');

-- Forged super_admin session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.superAdminSessionId}', '${f.superAdminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- Forged admin session (the 403 case).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.adminSessionId}', '${f.adminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-288-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file],
    { stdio: ["ignore", "inherit", "pipe"] },
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-288 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   superAdminSessionId = ${FIXTURE.superAdminSessionId} (role=super_admin → 200)`);
  console.log(`[seed]   adminSessionId      = ${FIXTURE.adminSessionId} (role=admin → 403)`);
  console.log(`[seed]   targetId            = ${FIXTURE.targetId} (role=user → promoted to expert)`);
}

// Run the seed only when invoked directly (tsx), NOT when the probe imports
// FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-admin-role-update-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
