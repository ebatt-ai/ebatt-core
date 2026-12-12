/**
 * Seed for the EBATT-491 §8.A monotonicity-enforcement runtime probe (Sprint 2).
 *
 * EBATT-491 makes DR-MON-001/DR-MON-002 enforcing on the CSV import path
 * (Sprint 1) and on the curated Atlas PUT (Sprint 2). Proving either at runtime
 * needs fixtures no other seed provides:
 *
 *   - a CORE battery that already carries a stored discharge curve, because the
 *     load-bearing assertion (RA-4) is that a REJECTED model's stored curve
 *     SURVIVES. Against an empty catalogue that assertion is vacuous: nothing
 *     was there to destroy.
 *   - an ATLAS product with curated rates, because RA-6 asserts a 400 from the
 *     PUT *and* that the previously curated rows are unchanged afterwards.
 *
 * R3 (plan §6), resolved here rather than at probe time: core `batteries.id` is
 * INTEGER PRIMARY KEY AUTOINCREMENT (migrations/0003_battery-tables.sql:17), so
 * the probe cannot guess the id it must GET. SQLite permits an EXPLICIT integer
 * primary key on an AUTOINCREMENT column, so the battery is seeded at a fixed id
 * in the 491xxxx band and exported as FIXTURE.batteryId. The probe never has to
 * resolve it by search, which would add a failure mode unrelated to this spec.
 *
 * R2 (plan §6), resolved by reading src/lib/api/authorization.ts:19-51: the role
 * check is a HIERARCHY (`userLevel >= requiredLevel`, super_admin=2, admin=1),
 * not an exact-match set. One forged `super_admin` session therefore satisfies
 * BOTH the CSV import route (requireRole "admin") and the Atlas PUT
 * (requireRole "super_admin"). A second session is not needed.
 *
 * Sessions are opaque DB-backed tokens (`src/lib/auth/session.ts`), so a valid
 * super_admin session is forged by direct INSERT — no cloud credentials needed.
 * Pattern copied from `scripts/seed-ebatt-490-atlas-discharge-e2e.ts:188-200`.
 *
 * Its `org_ebatt` `owner` membership (EBATT-651 §2) is seeded after the user, with
 * an explicit delete before the user delete: 0086's backfill gives a production
 * ebatt-home super_admin exactly that row, and `PRAGMA foreign_keys = OFF` means no
 * cascade would clean it up on a rerun.
 *
 * Cleanup is children-first and idempotent, so the seed may be re-run. It also
 * clears the core `discharge_rates` the PROBE itself writes (RA-2/RA-5), which
 * are not present at first run but are on every run after.
 *
 * LOCAL/CI ONLY. Never run against production.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-491-monotonicity-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

const SEEDED_AT = "2026-09-14T00:00:00.000Z";

/**
 * The curated Atlas rows RA-6 asserts are UNCHANGED after its rejected PUT.
 * Strictly descending on the duration axis and a single end-voltage column, so
 * the seeded set is itself admissible under both monotonicity rules — a seed
 * that planted a violation would make RA-6 unfalsifiable.
 */
const CURATED_ROWS = [
  { endVoltageVpc: 1.75, durationMinutes: 60, amps: 100.0 },
  { endVoltageVpc: 1.75, durationMinutes: 120, amps: 55.0 },
  { endVoltageVpc: 1.75, durationMinutes: 240, amps: 30.0 },
] as const;

/**
 * Deterministic fixture identifiers, shared with the probe
 * (`verify-ebatt-491-monotonicity-runtime.ts` imports FIXTURE from here) so the
 * two cannot drift. Atlas ids are TEXT (migrations 0045/0066); core catalogue
 * ids are INTEGER.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  superAdminId: "491e0000-0000-4000-8000-000000000001",
  superAdminEmail: "e2e-superadmin491@ebatt.ai",
  /** Opaque session token presented as the `ebatt_session` cookie. */
  superAdminSessionId:
    "491e0000-0000-4000-8000-000000000002e2e491superadmincookie",

  /** Core catalogue — the CSV import legs (RA-2..RA-5). */
  manufacturerId: 4910000,
  manufacturerName: "EBATT-491 Fixture Co",
  /** Explicit, NOT autoincrement — see R3 in the header. */
  batteryId: 4910001,
  modelName: "EBATT491-MONO",

  /** Atlas curated path — RA-6. */
  atlasManufacturerId: "4910000",
  atlasProductId: "4910001",
  atlasModelNumber: "EBATT491-ATLAS-MONO",
  curatedRows: CURATED_ROWS,
} as const;

/**
 * Idempotent cleanup. Children before parents. `discharge_rates` is deleted via
 * a subselect on `batteries`, so it must precede the `batteries` delete or the
 * rows are orphaned rather than removed.
 */
function buildCleanupSql(): string {
  const f = FIXTURE;
  const batterySubselect = `SELECT id FROM batteries WHERE tenant_id = '${f.tenantId}' AND model_name = '${f.modelName}'`;
  return `
PRAGMA defer_foreign_keys = TRUE;

-- Core catalogue, children first. discharge_rates covers both the seeded curve
-- and whatever the probe's RA-2/RA-5 imports wrote on a previous run.
DELETE FROM quote_responses   WHERE battery_id IN (${batterySubselect});
DELETE FROM discharge_rates   WHERE battery_id IN (${batterySubselect});
DELETE FROM battery_documents WHERE battery_id IN (${batterySubselect});
DELETE FROM batteries         WHERE tenant_id = '${f.tenantId}' AND model_name = '${f.modelName}';
DELETE FROM manufacturers     WHERE name = '${f.manufacturerName}';

-- Atlas fixture rows, children first.
DELETE FROM atlas_promotions              WHERE atlas_product_id = '${f.atlasProductId}'
                                             OR atlas_manufacturer_id = '${f.atlasManufacturerId}';
DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id = '${f.atlasProductId}';
DELETE FROM atlas_product_curation        WHERE atlas_product_id = '${f.atlasProductId}';
DELETE FROM atlas_certificates            WHERE manufacturer_id = '${f.atlasManufacturerId}';
DELETE FROM atlas_products                WHERE product_id = '${f.atlasProductId}';
DELETE FROM atlas_manufacturers           WHERE manufacturer_id = '${f.atlasManufacturerId}';

-- Forged session + its user.
DELETE FROM user_sessions WHERE id = '${f.superAdminSessionId}';
DELETE FROM memberships   WHERE user_id = '${f.superAdminId}';
DELETE FROM users         WHERE id = '${f.superAdminId}';
`.trim();
}

/** Curated rate VALUES generated from FIXTURE so seeded and asserted literals cannot drift. */
function buildCuratedRateValues(): string {
  const f = FIXTURE;
  return CURATED_ROWS.map(
    (r) =>
      `('${f.atlasProductId}', ${r.endVoltageVpc}, ${r.durationMinutes}, ${r.amps}, '${f.superAdminEmail}', '${SEEDED_AT}')`,
  ).join(",\n  ");
}

/** Parent-first inserts: tenants -> users -> sessions -> core catalogue -> atlas. */
function buildSeedSql(): string {
  const f = FIXTURE;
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

-- One super_admin covers BOTH routes: requireRole is a hierarchy, not an
-- exact-match set (authorization.ts:19-51). See R2 in the header.
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.superAdminId}', '${f.superAdminEmail}', 1, 'ebatt.ai', 'business',
   'Supa', 'Admin', 'active', '${f.tenantId}', 'super_admin');

-- EBATT-651: the org_ebatt owner membership 0086's backfill gives a production
-- ebatt-home super_admin.
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${f.superAdminId}', 'org_ebatt', 'owner', 'operator');

-- Forged session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.superAdminSessionId}', '${f.superAdminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- Core catalogue. The battery carries an EXPLICIT id despite the column being
-- AUTOINCREMENT, so the probe can GET /api/v1/batteries/{id} directly (R3).
-- Its discharge curve is deliberately left EMPTY: RA-2 establishes it through
-- the real import route, which is what RA-4 then proves survives RA-3.
INSERT INTO manufacturers (id, name, country, website_url)
VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX', NULL);

INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES
  (${f.batteryId}, ${f.manufacturerId}, '${f.modelName}', NULL, 'VRLA', 12.0,
   6, 100.0, 330, 173, 220, '${f.tenantId}');

-- Atlas curated path (RA-6). atlas_stage='approved' mirrors the EBATT-490 donor.
INSERT INTO atlas_manufacturers
  (manufacturer_id, name, country, region, web_url, crm_doctype_name,
   crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at)
VALUES
  ('${f.atlasManufacturerId}', '${f.manufacturerName}', 'XX', 'EMEA', NULL, NULL,
   'approved', 'approved', 1, '${SEEDED_AT}', '${SEEDED_AT}');

INSERT INTO atlas_products
  (product_id, manufacturer_id, chemistry, application_type, model_number,
   voltage_nominal, capacity_ah, form_factor, source_url, created_at, updated_at)
VALUES
  ('${f.atlasProductId}', '${f.atlasManufacturerId}', 'vrla', 'telecom_dc',
   '${f.atlasModelNumber}', 12.0, 100.0, 'block', NULL, '${SEEDED_AT}', '${SEEDED_AT}');

-- chemistry_mapped='VRLA' so resolveMappedChemistry returns a real chemistry and
-- the EODV leaf actually runs, rather than being skipped for a null mapping.
INSERT INTO atlas_product_curation
  (atlas_product_id, cell_count, length_mm, width_mm, height_mm,
   corrected_nominal_voltage, corrected_capacity_ah, chemistry_mapped,
   chemistry_confirmed, updated_by, updated_at)
VALUES
  ('${f.atlasProductId}', 6, 330, 173, 220, 12.0, 100.0, 'VRLA', 1,
   '${f.superAdminEmail}', '${SEEDED_AT}');

INSERT INTO atlas_product_discharge_rates
  (atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at)
VALUES
  ${buildCuratedRateValues()};
`.trim();
}

type BatteryReadback = { id: number; model_name: string; tenant_id: string };
type CuratedRateReadback = {
  atlas_product_id: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
};
type SessionReadback = {
  id: string;
  user_id: string;
  is_active: number;
  role: string;
};

/** Runs one SQL batch. Throws after echoing wrangler's stderr so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-491-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    return execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        D1_NAME,
        "--local",
        "--config",
        WRANGLER_CONFIG,
        "--file",
        file,
        ...extraArgs,
      ],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr: unknown }).stderr ?? "")
        : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function parseD1Rows<T>(jsonOutput: string): T[] {
  const parsed: unknown = JSON.parse(jsonOutput);
  if (Array.isArray(parsed)) {
    const first = parsed[0] as { results?: T[] } | undefined;
    return first?.results ?? [];
  }
  return (parsed as { results?: T[] }).results ?? [];
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[seed] ${msg}`);
}

/**
 * Throws unless the battery landed at the EXPLICIT id the probe will GET. This
 * is the readback that matters: if SQLite ever ignored the explicit id, RA-4
 * would fail against an unrelated battery and read as a product defect.
 */
function verifyBatteryReadback(json: string): void {
  const rows = parseD1Rows<BatteryReadback>(json);
  assert(rows.length === 1, `battery readback expected 1 row, got ${rows.length}`);
  const row = rows[0]!;
  assert(
    row.id === FIXTURE.batteryId,
    `battery id expected ${FIXTURE.batteryId}, got ${row.id} — the explicit primary key did not take`,
  );
  assert(
    row.model_name === FIXTURE.modelName,
    `battery model_name expected "${FIXTURE.modelName}", got "${row.model_name}"`,
  );
  assert(
    row.tenant_id === FIXTURE.tenantId,
    `battery tenant_id expected "${FIXTURE.tenantId}", got "${row.tenant_id}"`,
  );
}

/** Throws unless the battery starts with NO stored curve — RA-2 must establish it. */
function verifyNoStoredCurve(json: string): void {
  const rows = parseD1Rows<{ n: number }>(json);
  const n = rows[0]?.n ?? -1;
  assert(
    n === 0,
    `expected 0 pre-existing discharge_rates for battery ${FIXTURE.batteryId}, got ${n}`,
  );
}

/** Throws unless the curated rows match FIXTURE.curatedRows exactly — RA-6's baseline. */
function verifyCuratedRateReadback(json: string): void {
  const rows = parseD1Rows<CuratedRateReadback>(json);
  assert(
    rows.length === CURATED_ROWS.length,
    `curated rate readback expected ${CURATED_ROWS.length} rows, got ${rows.length}`,
  );
  for (const expected of CURATED_ROWS) {
    const found = rows.find(
      (r) =>
        r.end_voltage_vpc === expected.endVoltageVpc &&
        r.duration_minutes === expected.durationMinutes,
    );
    assert(
      found !== undefined,
      `curated row ${expected.endVoltageVpc}V/${expected.durationMinutes}min missing`,
    );
    assert(
      found!.amps === expected.amps,
      `curated row ${expected.endVoltageVpc}V/${expected.durationMinutes}min amps expected ${expected.amps}, got ${found!.amps}`,
    );
  }
}

/** Throws unless the forged session resolves to an ACTIVE super_admin. */
function verifySessionReadback(json: string): void {
  const rows = parseD1Rows<SessionReadback>(json);
  assert(rows.length === 1, `session readback expected 1 row, got ${rows.length}`);
  const row = rows[0]!;
  assert(
    row.user_id === FIXTURE.superAdminId,
    `session user_id mismatch: "${row.user_id}"`,
  );
  assert(row.is_active === 1, `session is_active expected 1, got ${row.is_active}`);
  assert(
    row.role === "super_admin",
    `session subject role expected super_admin, got "${row.role}"`,
  );
}

function main(): void {
  const f = FIXTURE;
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-491 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  verifyBatteryReadback(
    runD1(
      `SELECT id, model_name, tenant_id FROM batteries WHERE id = ${f.batteryId};`,
      "readback-battery",
      ["--json"],
    ),
  );
  verifyNoStoredCurve(
    runD1(
      `SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id = ${f.batteryId};`,
      "readback-curve",
      ["--json"],
    ),
  );
  verifyCuratedRateReadback(
    runD1(
      `SELECT atlas_product_id, end_voltage_vpc, duration_minutes, amps FROM atlas_product_discharge_rates WHERE atlas_product_id = '${f.atlasProductId}' ORDER BY end_voltage_vpc, duration_minutes;`,
      "readback-curated",
      ["--json"],
    ),
  );
  verifySessionReadback(
    runD1(
      `SELECT s.id, s.user_id, s.is_active, u.role FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = '${f.superAdminSessionId}';`,
      "readback-session",
      ["--json"],
    ),
  );
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   core battery   ${f.modelName} (id=${f.batteryId}, no stored curve yet)`);
  console.log(
    `[seed]   atlas product  ${f.atlasModelNumber} (id=${f.atlasProductId}, ${CURATED_ROWS.length} curated rows)`,
  );
  console.log(`[seed]   super_admin session cookie = ebatt_session=${f.superAdminSessionId}`);
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (
  process.argv[1] &&
  /seed-ebatt-491-monotonicity-e2e(\.ts)?$/.test(process.argv[1])
) {
  main();
}
