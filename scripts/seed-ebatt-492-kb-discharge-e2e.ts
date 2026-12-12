/**
 * Seed for the EBATT-492 §8.A /kb discharge-rate receiver + clobber-guard probe.
 *
 * `atlas_product_discharge_rates` holds ZERO rows in CI's local D1, so without a
 * fixture the probe would be vacuously green. This seeds two Atlas products under
 * one manufacturer that differ ONLY in their starting discharge rows, so each leg
 * turns on the row set and nothing else:
 *
 *   CLEAN  (4920001) — no rows                     -> the machine path may write
 *   HELD   (4920002) — one row entered_by
 *                      'ebatt492-reviewer'         -> the clobber guard must refuse
 *
 * HELD's seeded row deliberately sits at the SAME (end_voltage_vpc,
 * duration_minutes) tuple the probe's dump carries, and at a distinctive `amps`
 * (REVIEWER_AMPS), so an overwrite would be unmistakable rather than invisible.
 *
 * NO `atlas_product_curation` rows are seeded: RA-6 asserts curation is unreachable
 * from this path, and "still absent" is an accepted RA-6 outcome. Cleanup still
 * DELETEs from that table for the fixture ids, so a row leaked by a prior run cannot
 * make RA-6 vacuous.
 *
 * NO forged session and no `users`/`user_sessions` rows, unlike the EBATT-490 seed:
 * every leg of this probe goes over the HMAC path or straight to local D1. A
 * cookie-gated leg would self-skip in CI and contribute zero legs — the dead-probe
 * class the ra-floor cannot catch (spec §8.A).
 *
 * Cleanup-then-seed, so the probe is re-runnable and RA-7's idempotency leg starts
 * from a known state.
 *
 * LOCAL/CI ONLY. Never run against production.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-492-kb-discharge-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

const SEED_ISO = "2026-09-14T00:00:00.000Z";

/**
 * Deterministic fixture identifiers, shared with the probe
 * (`verify-ebatt-492-kb-discharge-runtime.ts` imports FIXTURE from here) so the two
 * cannot drift. All atlas ids are TEXT (migrations 0045/0066). The `492xxxx` band is
 * this spec's alone — it does not collide with EBATT-490's `490xxxx` fixtures.
 */
export const FIXTURE = {
  manufacturerId: "4920000",
  manufacturerName: "EBATT-492 Fixture Co",
  /** The literal the machine path stamps. Asserted, never imported from src/ — the
   *  probe's job includes catching a drift in ATLAS_EXTRACTION_ENTERED_BY itself. */
  machineEnteredBy: "atlas-extraction",
  /** A reviewer identity that is NOT the machine identity, so the guard trips. */
  reviewerEnteredBy: "ebatt492-reviewer",
  /** No discharge rows — the machine path is free to write this product. */
  clean: {
    id: "4920001",
    modelNumber: "EBATT492-CLEAN",
    expectedStartRowCount: 0,
  },
  /** One reviewer-entered row — the machine path must treat it as a no-op. */
  held: {
    id: "4920002",
    modelNumber: "EBATT492-REVIEWER-HELD",
    expectedStartRowCount: 1,
    /** The tuple the probe's dump also carries, so a clobber is detectable. */
    endVoltageVpc: 1.75,
    durationMinutes: 60,
    /** Distinctive on purpose: no dump this probe sends uses this value. */
    amps: 999.0,
    enteredAt: SEED_ISO,
  },
} as const;

const PRODUCT_IDS = [FIXTURE.clean.id, FIXTURE.held.id].map((id) => `'${id}'`).join(", ");

/** Idempotent cleanup, children before parents. */
function buildCleanupSql(): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id IN (${PRODUCT_IDS});
-- Never seeded, but cleared anyway: a row leaked by a prior run would make RA-6
-- (curation unreachable from the /kb path) compare two identical non-empty states
-- and pass without asserting anything.
DELETE FROM atlas_product_curation        WHERE atlas_product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_products                WHERE product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_manufacturers           WHERE manufacturer_id = '${FIXTURE.manufacturerId}';
`.trim();
}

/** Parent-first inserts: manufacturer -> products -> the single reviewer rate row. */
function buildSeedSql(): string {
  const f = FIXTURE;
  const product = (id: string, modelNumber: string): string =>
    `('${id}', '${f.manufacturerId}', 'vrla', 'telecom_dc', '${modelNumber}', 12.0, 100.0, 'block', NULL, '${SEED_ISO}', '${SEED_ISO}')`;
  return `
PRAGMA foreign_keys = OFF;

-- Seeded so both fixtures are reachable by the EBATT-316 review grid, which lists
-- products by manufacturer (spec §8.A closing paragraph).
INSERT INTO atlas_manufacturers
  (manufacturer_id, name, country, region, web_url, crm_doctype_name,
   crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at)
VALUES
  ('${f.manufacturerId}', '${f.manufacturerName}', 'XX', 'EMEA', NULL, NULL,
   'lead', 'under_review', 0, '${SEED_ISO}', '${SEED_ISO}');

INSERT INTO atlas_products
  (product_id, manufacturer_id, chemistry, application_type, model_number,
   voltage_nominal, capacity_ah, form_factor, source_url, created_at, updated_at)
VALUES
  ${product(f.clean.id, f.clean.modelNumber)},
  ${product(f.held.id, f.held.modelNumber)};

-- The ONE reviewer-entered row. CLEAN deliberately gets none.
INSERT INTO atlas_product_discharge_rates
  (atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at)
VALUES
  ('${f.held.id}', ${f.held.endVoltageVpc}, ${f.held.durationMinutes}, ${f.held.amps},
   '${f.reviewerEnteredBy}', '${f.held.enteredAt}');
`.trim();
}

interface RateReadback {
  atlas_product_id: string;
  entered_by: string;
  amps: number;
}
interface ProductReadback {
  product_id: string;
}

/** Runs one SQL batch. Throws after echoing wrangler's stderr so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-492-seed-"));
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

/** Throws unless both products exist. */
function verifyProductReadback(json: string): void {
  const rows = parseD1Rows<ProductReadback>(json);
  assert(rows.length === 2, `product readback expected 2 rows, got ${rows.length}`);
  for (const id of [FIXTURE.clean.id, FIXTURE.held.id]) {
    assert(
      rows.some((r) => r.product_id === id),
      `product ${id} missing from readback`,
    );
  }
}

/** Throws unless CLEAN holds 0 rows and HELD holds exactly the one reviewer row. */
function verifyRateReadback(json: string): void {
  const rows = parseD1Rows<RateReadback>(json);
  const clean = rows.filter((r) => r.atlas_product_id === FIXTURE.clean.id);
  const held = rows.filter((r) => r.atlas_product_id === FIXTURE.held.id);
  assert(
    clean.length === FIXTURE.clean.expectedStartRowCount,
    `${FIXTURE.clean.modelNumber} expected ${FIXTURE.clean.expectedStartRowCount} rate rows, got ${clean.length}`,
  );
  assert(
    held.length === FIXTURE.held.expectedStartRowCount,
    `${FIXTURE.held.modelNumber} expected ${FIXTURE.held.expectedStartRowCount} rate rows, got ${held.length}`,
  );
  assert(
    held[0]?.entered_by === FIXTURE.reviewerEnteredBy,
    `${FIXTURE.held.modelNumber} entered_by expected "${FIXTURE.reviewerEnteredBy}", got "${held[0]?.entered_by}"`,
  );
  assert(
    held[0]?.amps === FIXTURE.held.amps,
    `${FIXTURE.held.modelNumber} amps expected ${FIXTURE.held.amps}, got ${held[0]?.amps}`,
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-492 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  verifyProductReadback(
    runD1(
      `SELECT product_id FROM atlas_products WHERE product_id IN (${PRODUCT_IDS}) ORDER BY product_id;`,
      "readback-products",
      ["--json"],
    ),
  );
  verifyRateReadback(
    runD1(
      `SELECT atlas_product_id, entered_by, amps FROM atlas_product_discharge_rates WHERE atlas_product_id IN (${PRODUCT_IDS}) ORDER BY atlas_product_id, duration_minutes;`,
      "readback-rates",
      ["--json"],
    ),
  );
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   manufacturerId = ${FIXTURE.manufacturerId}`);
  console.log(
    `[seed]   ${FIXTURE.clean.modelNumber} (id=${FIXTURE.clean.id}) — 0 rate rows, writable by the machine path`,
  );
  console.log(
    `[seed]   ${FIXTURE.held.modelNumber} (id=${FIXTURE.held.id}) — 1 row entered_by='${FIXTURE.reviewerEnteredBy}', amps=${FIXTURE.held.amps}`,
  );
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-492-kb-discharge-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
