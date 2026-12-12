/**
 * Seed for the EBATT-490 §8.A discharge-gate runtime probe (Sprint 4).
 *
 * `atlas_product_discharge_rates` holds ZERO rows in CI's local D1, so without
 * its own fixture the probe would be vacuously green. This seeds three Atlas
 * products under one approved manufacturer that differ ONLY in their discharge
 * rows, so each leg turns on the row set and nothing else:
 *
 *   ZERO     — no rows          -> discharge_row_count 0, anchor_missing true,
 *                                  promote 409 `discharge_rows_missing`
 *   NOANCHOR — 60/120/240 min   -> 3, true, promote NOT that 409 (advisory only)
 *   ANCHORED — 60/120/240/480   -> 4, false
 *
 * Every product gets an `atlas_product_curation` row carrying all four
 * curation-only spec fields plus `corrected_*` voltage/capacity and
 * `chemistry_confirmed = 1`, so `specs_complete` and `chemistry_status` are both
 * green and `evaluatePromotionGates` reaches the discharge check
 * (promotion-readiness.ts:95-113, promotion-gates.ts:89-115).
 *
 * The manufacturer is seeded `atlas_stage = 'approved'` so the `source_balance`
 * gate is skipped entirely (promotion-gates.ts's stage-conditional branch) and
 * cannot mask the leg under test.
 *
 * LOAD-BEARING, not incidental: `source_url` is NULL on every product and no
 * `atlas_certificates` rows are seeded. With the probe POSTing `documents: []`,
 * `buildMirrorCandidates` (promotion-candidates.ts:78-105) iterates an empty
 * `requested` list and returns zero candidates, so `mirrorDocuments` never
 * touches the R2 `DATASHEET_STORAGE` binding and RA-5 cannot 422 for a reason
 * unrelated to this spec.
 *
 * Sessions are opaque DB-backed tokens (`src/lib/auth/session.ts`), so a valid
 * super_admin session is forged by direct INSERT — no cloud credentials needed.
 * Pattern copied from `scripts/seed-admin-role-update-e2e.ts:67-129`.
 *
 * Cleanup is children-first. Beyond the fixed `490xxxx` atlas band it also
 * clears the CORE-catalog artefacts a successful RA-5 promote writes —
 * `atlas_promotions`, `battery_documents`, `discharge_rates`, `batteries`,
 * `manufacturers` (promotion-writer.ts:84,:130,:138,:216 plus
 * `upsertManufacturer`) — because core ids are autoincrement and therefore NOT
 * in the 490xxxx band, so those deletes key on tenant + the fixture names.
 *
 * LOCAL/CI ONLY. Never run against production.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-490-atlas-discharge-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Every seeded rate row sits at this end voltage except ANCHORED's anchor row,
 *  which deliberately sits elsewhere — the anchor check is end-voltage-agnostic
 *  (SPEC §2 / plan DP-4), and seeding it off-column proves that on a real runtime. */
const END_VOLTAGE_VPC = 1.75;
const ANCHOR_END_VOLTAGE_VPC = 1.6;
const ANCHOR_MINUTES = 480;

/**
 * Deterministic fixture identifiers, shared with the probe
 * (`verify-ebatt-490-discharge-gate-runtime.ts` imports FIXTURE from here) so
 * the two cannot drift. All atlas ids are TEXT (migrations 0045/0066).
 */
export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: "4900000",
  manufacturerName: "EBATT-490 Fixture Co",
  superAdminId: "490e0000-0000-4000-8000-000000000001",
  superAdminEmail: "e2e-superadmin490@ebatt.ai",
  /** Opaque session token presented as the `ebatt_session` cookie. */
  superAdminSessionId: "490e0000-0000-4000-8000-000000000002e2e490superadmincookie",
  /** No discharge rows — the gate must refuse this one. */
  zero: {
    id: "4900001",
    modelNumber: "EBATT490-ZERO-ROWS",
    rows: [] as ReadonlyArray<{ durationMinutes: number; endVoltageVpc: number; amps: number }>,
    expectedRowCount: 0,
    expectedAnchorMissing: true,
  },
  /** Rows but no 480-minute anchor — advisory chip, NOT a gate. */
  noanchor: {
    id: "4900002",
    modelNumber: "EBATT490-NO-ANCHOR",
    rows: [
      { durationMinutes: 60, endVoltageVpc: END_VOLTAGE_VPC, amps: 100.0 },
      { durationMinutes: 120, endVoltageVpc: END_VOLTAGE_VPC, amps: 55.0 },
      { durationMinutes: 240, endVoltageVpc: END_VOLTAGE_VPC, amps: 30.0 },
    ],
    expectedRowCount: 3,
    expectedAnchorMissing: true,
  },
  /** Carries the 480-minute anchor, at a DIFFERENT end voltage from its siblings. */
  anchored: {
    id: "4900003",
    modelNumber: "EBATT490-ANCHORED",
    rows: [
      { durationMinutes: 60, endVoltageVpc: END_VOLTAGE_VPC, amps: 100.0 },
      { durationMinutes: 120, endVoltageVpc: END_VOLTAGE_VPC, amps: 55.0 },
      { durationMinutes: 240, endVoltageVpc: END_VOLTAGE_VPC, amps: 30.0 },
      { durationMinutes: ANCHOR_MINUTES, endVoltageVpc: ANCHOR_END_VOLTAGE_VPC, amps: 16.0 },
    ],
    expectedRowCount: 4,
    expectedAnchorMissing: false,
  },
} as const;

type FixtureProduct = typeof FIXTURE.zero | typeof FIXTURE.noanchor | typeof FIXTURE.anchored;

const PRODUCTS: readonly FixtureProduct[] = [FIXTURE.zero, FIXTURE.noanchor, FIXTURE.anchored];

const PRODUCT_IDS = PRODUCTS.map((p) => `'${p.id}'`).join(", ");
const MODEL_NUMBERS = PRODUCTS.map((p) => `'${p.modelNumber}'`).join(", ");

/**
 * Idempotent cleanup. Children before parents, and the core-catalog artefacts of
 * a prior successful promote BEFORE `batteries` — the `discharge_rates` /
 * `battery_documents` / `quote_responses` deletes read `batteries` by subselect,
 * so deleting `batteries` first would orphan them.
 */
function buildCleanupSql(): string {
  const batterySubselect = `SELECT id FROM batteries WHERE tenant_id = '${FIXTURE.tenantId}' AND model_name IN (${MODEL_NUMBERS})`;
  const coreMfrSubselect = `SELECT id FROM manufacturers WHERE name = '${FIXTURE.manufacturerName}'`;
  return `
PRAGMA defer_foreign_keys = TRUE;

-- Core-catalog artefacts written by a prior successful RA-5 promote.
DELETE FROM quote_responses   WHERE battery_id IN (${batterySubselect});
DELETE FROM discharge_rates   WHERE battery_id IN (${batterySubselect});
DELETE FROM battery_documents WHERE battery_id IN (${batterySubselect})
                                 OR manufacturer_id IN (${coreMfrSubselect});
DELETE FROM batteries         WHERE tenant_id = '${FIXTURE.tenantId}' AND model_name IN (${MODEL_NUMBERS});
DELETE FROM manufacturers     WHERE name = '${FIXTURE.manufacturerName}';
DELETE FROM atlas_promotions  WHERE atlas_product_id IN (${PRODUCT_IDS})
                                 OR atlas_manufacturer_id = '${FIXTURE.manufacturerId}';

-- Atlas fixture rows, children first.
DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_product_curation        WHERE atlas_product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_certificates            WHERE manufacturer_id = '${FIXTURE.manufacturerId}';
DELETE FROM atlas_products                WHERE product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_manufacturers           WHERE manufacturer_id = '${FIXTURE.manufacturerId}';

-- Forged session + its user. The explicit membership delete is load-bearing:
-- cleanup never enables foreign_keys, so memberships' ON DELETE CASCADE does not fire.
DELETE FROM memberships   WHERE user_id = '${FIXTURE.superAdminId}';
DELETE FROM user_sessions WHERE id = '${FIXTURE.superAdminSessionId}';
DELETE FROM users         WHERE id = '${FIXTURE.superAdminId}';
`.trim();
}

/** Rate VALUES generated from FIXTURE.*.rows so seeded and asserted literals cannot drift. */
function buildRateValues(): string {
  return PRODUCTS.flatMap((p) =>
    p.rows.map(
      (r) =>
        `('${p.id}', ${r.endVoltageVpc}, ${r.durationMinutes}, ${r.amps}, '${FIXTURE.superAdminEmail}', '2026-09-14T00:00:00.000Z')`,
    ),
  ).join(",\n  ");
}

/** Parent-first inserts: tenants -> users -> sessions -> atlas manufacturer -> products -> curation -> rates. */
function buildSeedSql(): string {
  const f = FIXTURE;
  const productValues = PRODUCTS.map(
    (p) =>
      `('${p.id}', '${f.manufacturerId}', 'vrla', 'telecom_dc', '${p.modelNumber}', 12.0, 100.0, 'block', NULL, '2026-09-14T00:00:00.000Z', '2026-09-14T00:00:00.000Z')`,
  ).join(",\n  ");
  // All six REQUIRED_SPEC_FIELDS resolvable: cell_count + the three dimensions
  // come ONLY from curation; voltage/capacity come from corrected_* here.
  const curationValues = PRODUCTS.map(
    (p) =>
      `('${p.id}', 6, 330, 173, 220, 12.0, 100.0, 'VRLA', 1, '${f.superAdminEmail}', '2026-09-14T00:00:00.000Z')`,
  ).join(",\n  ");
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

-- Super_admin user: the promote and review routes both requireRole('super_admin').
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.superAdminId}', '${f.superAdminEmail}', 1, 'ebatt.ai', 'business',
   'Supa', 'Admin', 'active', '${f.tenantId}', 'super_admin');

-- EBATT-651 §2: the org_ebatt membership 0086's backfill gives an existing
-- super_admin. Without it the swapped requirePlatformRole guard answers 403.
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${f.superAdminId}', 'org_ebatt', 'owner', 'operator');

-- Forged session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.superAdminSessionId}', '${f.superAdminId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- atlas_stage='approved' so the source_balance gate is skipped and cannot mask
-- the discharge gate under test.
INSERT INTO atlas_manufacturers
  (manufacturer_id, name, country, region, web_url, crm_doctype_name,
   crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at)
VALUES
  ('${f.manufacturerId}', '${f.manufacturerName}', 'XX', 'EMEA', NULL, NULL,
   'approved', 'approved', 1, '2026-09-14T00:00:00.000Z', '2026-09-14T00:00:00.000Z');

-- source_url NULL on every product: keeps buildMirrorCandidates empty (see header).
INSERT INTO atlas_products
  (product_id, manufacturer_id, chemistry, application_type, model_number,
   voltage_nominal, capacity_ah, form_factor, source_url, created_at, updated_at)
VALUES
  ${productValues};

INSERT INTO atlas_product_curation
  (atlas_product_id, cell_count, length_mm, width_mm, height_mm,
   corrected_nominal_voltage, corrected_capacity_ah, chemistry_mapped,
   chemistry_confirmed, updated_by, updated_at)
VALUES
  ${curationValues};

INSERT INTO atlas_product_discharge_rates
  (atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at)
VALUES
  ${buildRateValues()};
`.trim();
}

type CurationReadback = { atlas_product_id: string; chemistry_confirmed: number; cell_count: number | null };
type RateReadback = { atlas_product_id: string; end_voltage_vpc: number; duration_minutes: number };
type SessionReadback = { id: string; user_id: string; is_active: number; role: string };
type MembershipReadback = { user_id: string; org_id: string; role: string };

/** Runs one SQL batch. Throws after echoing wrangler's stderr so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-490-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    return execFileSync(
      "npx",
      ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file, ...extraArgs],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr ?? "") : "";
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

/** Throws unless all three products carry a confirmed curation row. */
function verifyCurationReadback(json: string): void {
  const rows = parseD1Rows<CurationReadback>(json);
  assert(rows.length === 3, `curation readback expected 3 rows, got ${rows.length}`);
  for (const row of rows) {
    assert(row.chemistry_confirmed === 1, `${row.atlas_product_id} chemistry_confirmed expected 1, got ${row.chemistry_confirmed}`);
    assert(row.cell_count === 6, `${row.atlas_product_id} cell_count expected 6, got ${row.cell_count}`);
  }
}

/** Throws unless each product's rate rows match FIXTURE exactly — 0 / 3 / 4, anchor on ANCHORED only. */
function verifyRateReadback(json: string): void {
  const rows = parseD1Rows<RateReadback>(json);
  for (const product of PRODUCTS) {
    const mine = rows.filter((r) => r.atlas_product_id === product.id);
    assert(
      mine.length === product.expectedRowCount,
      `${product.modelNumber} rate readback expected ${product.expectedRowCount} rows, got ${mine.length}`,
    );
    const hasAnchor = mine.some((r) => r.duration_minutes === ANCHOR_MINUTES);
    assert(
      hasAnchor === !product.expectedAnchorMissing,
      `${product.modelNumber} anchor presence mismatch: hasAnchor=${hasAnchor}, expectedAnchorMissing=${product.expectedAnchorMissing}`,
    );
  }
  const total = PRODUCTS.reduce((n, p) => n + p.expectedRowCount, 0);
  assert(rows.length === total, `rate readback expected ${total} rows overall, got ${rows.length}`);
}

/** Throws unless the forged session resolves to an ACTIVE super_admin. */
function verifySessionReadback(json: string): void {
  const rows = parseD1Rows<SessionReadback>(json);
  assert(rows.length === 1, `session readback expected 1 row, got ${rows.length}`);
  const row = rows[0]!;
  assert(row.user_id === FIXTURE.superAdminId, `session user_id mismatch: "${row.user_id}"`);
  assert(row.is_active === 1, `session is_active expected 1, got ${row.is_active}`);
  assert(row.role === "super_admin", `session subject role expected super_admin, got "${row.role}"`);
}

/** Throws unless the forged super_admin holds exactly the org_ebatt operator membership. */
function verifyMembershipReadback(json: string): void {
  const rows = parseD1Rows<MembershipReadback>(json);
  assert(rows.length === 1, `membership readback expected 1 row, got ${rows.length}`);
  const row = rows[0]!;
  assert(row.user_id === FIXTURE.superAdminId, `membership user_id mismatch: "${row.user_id}"`);
  assert(row.org_id === "org_ebatt", `membership org_id expected org_ebatt, got "${row.org_id}"`);
  assert(row.role === "owner", `membership role expected owner, got "${row.role}"`);
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-490 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  verifyCurationReadback(
    runD1(
      `SELECT atlas_product_id, chemistry_confirmed, cell_count FROM atlas_product_curation WHERE atlas_product_id IN (${PRODUCT_IDS}) ORDER BY atlas_product_id;`,
      "readback-curation",
      ["--json"],
    ),
  );
  verifyRateReadback(
    runD1(
      `SELECT atlas_product_id, end_voltage_vpc, duration_minutes FROM atlas_product_discharge_rates WHERE atlas_product_id IN (${PRODUCT_IDS}) ORDER BY atlas_product_id, duration_minutes;`,
      "readback-rates",
      ["--json"],
    ),
  );
  verifySessionReadback(
    runD1(
      `SELECT s.id, s.user_id, s.is_active, u.role FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = '${FIXTURE.superAdminSessionId}';`,
      "readback-session",
      ["--json"],
    ),
  );
  verifyMembershipReadback(
    runD1(
      `SELECT user_id, org_id, role FROM memberships WHERE user_id = '${FIXTURE.superAdminId}';`,
      "readback-membership",
      ["--json"],
    ),
  );
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   manufacturerId = ${FIXTURE.manufacturerId} (atlas_stage=approved)`);
  for (const p of PRODUCTS) {
    console.log(
      `[seed]   ${p.modelNumber} (id=${p.id}) — ${p.expectedRowCount} rate rows, anchor_missing=${p.expectedAnchorMissing}`,
    );
  }
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-490-atlas-discharge-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
