/**
 * Seed for the ebatt-ai/ebatt#947 runtime acceptance.
 *
 * #947: a valid 36-row discharge CSV imported nothing and reported, in green,
 * "Import successful (0 records processed)". The probe
 * (`scripts/verify-947-csv-import-runtime.ts`) drives
 * POST /api/v1/batteries/import against a REAL Workers runtime and asserts
 * (a) the discharge path writes all 36 rows and the curve is then readable, and
 * (b) the SAME file sent as `?type=batteries` — the #947 repro, because the only
 * Import CSV button used to hardcode that type — returns 422 with per-row
 * reasons, NOT a 200 styled as success.
 *
 * No live cloud credentials are required: sessions are opaque DB-backed tokens
 * (`src/lib/auth/session.ts`), so a valid admin session is forged by INSERT.
 *
 * What it seeds (fixed identifiers, idempotent — clears the prior run first):
 *   - tenant 'ebatt' (FK target of users.tenant_id)
 *   - an admin user + a forged admin session (the import route requires admin)
 *   - an `org_ebatt` `admin` membership for that admin (EBATT-651 §2)
 *   - manufacturer 'Hoppecke E2E'
 *   - battery 'grid | Xtreme VR 12-80' — the REAL production model name, quoted
 *     in the CSV and pipe-bearing, chemistry VRLA so DR-EVP-001/002 apply
 *   - NO discharge_rates rows: the probe's job is to create them
 *
 * Usage (CI / tester):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-947-csv-import-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

export const FIXTURE = {
  tenantId: "ebatt",
  adminId: "947e0000-0000-4000-8000-000000000001",
  adminEmail: "e2e-admin947@ebatt.ai",
  adminSessionId: "947e0000-0000-4000-8000-000000000002e2e947adminimportcookie",
  manufacturerName: "Hoppecke E2E",
  /**
   * The real production model name for battery 101 — 22 characters, pipe-bearing,
   * and QUOTED in the CSV. Pinning the exact string is the point: if the parser
   * ever stops stripping the delimiting quotes, the tenant-scoped lookup misses
   * and this probe reproduces #947 instead of passing.
   */
  modelName: "grid | Xtreme VR 12-80",
} as const;

function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM discharge_rates WHERE battery_id IN (
  SELECT b.id FROM batteries b
  JOIN manufacturers m ON m.id = b.manufacturer_id
  WHERE m.name = '${f.manufacturerName}'
);
DELETE FROM batteries WHERE manufacturer_id IN (
  SELECT id FROM manufacturers WHERE name = '${f.manufacturerName}'
);
DELETE FROM manufacturers  WHERE name = '${f.manufacturerName}';
DELETE FROM user_sessions  WHERE id = '${f.adminSessionId}';
DELETE FROM memberships    WHERE user_id = '${f.adminId}';
DELETE FROM users          WHERE id = '${f.adminId}';
`.trim();
}

function buildSeedSql(f: typeof FIXTURE): string {
  // model_name carries a single quote nowhere, so plain interpolation is safe;
  // it does carry a pipe, which is exactly what #947 was suspected of breaking.
  return `
PRAGMA foreign_keys = OFF;

INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.adminId}', '${f.adminEmail}', 1, 'ebatt.ai', 'business',
   'Ada', 'Admin', 'active', '${f.tenantId}', 'admin');

-- EBATT-651: the org_ebatt membership 0086's backfill gives a production ebatt-home admin.
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${f.adminId}', 'org_ebatt', 'admin', 'operator');

INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.adminSessionId}', '${f.adminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

INSERT INTO manufacturers (name, country)
VALUES ('${f.manufacturerName}', 'DE');

-- The battery the discharge CSV references. tenant_id matters: the lookup in
-- getBatteryByModelName is tenant-scoped and production serves two tenants.
INSERT INTO batteries
  (manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES
  ((SELECT id FROM manufacturers WHERE name = '${f.manufacturerName}'),
   '${f.modelName}', 'grid | Xtreme VR', 'VRLA', 12.0, 6, 80, 330, 173, 235,
   '${f.tenantId}');
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-947-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file],
    { stdio: ["ignore", "inherit", "pipe"] },
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for #947 runtime acceptance…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   adminSessionId = ${FIXTURE.adminSessionId}`);
  console.log(`[seed]   modelName      = ${FIXTURE.modelName}`);
}

// Run only when invoked directly (tsx), never when the probe imports FIXTURE.
if (process.argv[1] && /seed-947-csv-import-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
