/**
 * Seed for the EBATT-493 §8.A /kb curation pre-fill receiver + reviewer-clobber probe.
 *
 * `atlas_product_curation` holds ZERO rows for these ids in CI's local D1, so without
 * a fixture the probe would be vacuously green. This seeds three Atlas products under
 * one manufacturer that differ ONLY in their starting curation row, so each leg turns
 * on the row and nothing else:
 *
 *   CLEAN             (4930001) — no curation row at all
 *                                 -> the machine path may INSERT
 *   HELD              (4930002) — updated_by='ebatt493-reviewer', every reviewer
 *                                 column populated
 *                                 -> the ownership guard must refuse the whole product
 *   MACHINE_CONFIRMED (4930003) — updated_by='atlas-extraction' but
 *                                 chemistry_confirmed=1, chemistry_mapped and
 *                                 corrected_* set: a reviewer confirmed the chemistry
 *                                 and the machine then re-ran
 *                                 -> the guard does NOT fire, so the SET-list omission
 *                                    alone has to preserve those columns
 *
 * That third fixture is the one worth having. HELD is protected twice over (the guard
 * refuses it AND the column list cannot reach the reviewer columns), so HELD alone
 * would pass even if the SET list were wrong. MACHINE_CONFIRMED removes the guard from
 * the picture and leaves only the omission under test.
 *
 * `atlas_product_curation` declares NO foreign key to `atlas_products` (migration
 * 0066:51-67), so a curation row for an unknown product id is legal. The parent
 * atlas_products rows are seeded anyway, so both fixtures are reachable by the
 * EBATT-316 review grid — do NOT read their presence as an FK requirement, and do not
 * "fix" a missing parent elsewhere on that assumption.
 *
 * NO forged session and no `users`/`user_sessions` rows: every leg of the probe goes
 * over the HMAC path or straight to local D1. A cookie-gated leg would self-skip in CI
 * and contribute zero legs — the dead-probe class the ra-floor cannot catch.
 *
 * Cleanup-then-seed for these three ids only, so the probe is re-runnable.
 *
 * LOCAL/CI ONLY. Never run against production (production D1 is ebatt-users-v6).
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-493-curation-prefill-e2e.ts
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
 * (`verify-ebatt-493-curation-prefill-runtime.ts` imports FIXTURE from here) so the
 * two cannot drift. All atlas ids are TEXT (migrations 0045/0066). The `493xxxx` band
 * is this spec's alone — it collides with neither EBATT-490's `490xxxx` nor
 * EBATT-492's `492xxxx` fixtures.
 */
export const FIXTURE = {
  manufacturerId: "4930000",
  manufacturerName: "EBATT-493 Fixture Co",
  /** The literal the machine path stamps. Asserted, never imported from src/ — the
   *  probe's job includes catching a drift in ATLAS_EXTRACTION_ENTERED_BY itself. */
  machineUpdatedBy: "atlas-extraction",
  /** A reviewer identity that is NOT the machine identity, so the guard trips. */
  reviewerUpdatedBy: "ebatt493-reviewer",
  /** No curation row — the machine path is free to INSERT this product. */
  clean: {
    id: "4930001",
    modelNumber: "EBATT493-CLEAN",
    expectedStartRowCount: 0,
  },
  /** A fully-populated reviewer-owned row — the machine path must refuse it whole. */
  held: {
    id: "4930002",
    modelNumber: "EBATT493-REVIEWER-HELD",
    expectedStartRowCount: 1,
    /** Distinctive on purpose: no dump this probe sends carries these values. */
    cellCount: 2,
    lengthMm: 254,
    widthMm: 105,
    heightMm: 220,
    weightKg: 27.5,
    designLifeYears: 12,
    productRange: "Reviewer Range",
    correctedNominalVoltage: 11.9,
    correctedCapacityAh: 77.5,
    chemistryMapped: "VRLA",
    chemistryConfirmed: 1,
    notes: "measured on the bench",
    updatedAt: SEED_ISO,
  },
  /** Machine-owned, but chemistry-confirmed by a reviewer. The guard will NOT fire. */
  machineConfirmed: {
    id: "4930003",
    modelNumber: "EBATT493-MACHINE-CONFIRMED",
    expectedStartRowCount: 1,
    cellCount: 4,
    chemistryMapped: "LiFePO4",
    chemistryConfirmed: 1,
    correctedNominalVoltage: 12.8,
    correctedCapacityAh: 101.5,
    notes: "chemistry confirmed by review 2026-09-14",
    updatedAt: SEED_ISO,
  },
} as const;

const PRODUCT_IDS = [
  FIXTURE.clean.id,
  FIXTURE.held.id,
  FIXTURE.machineConfirmed.id,
]
  .map((id) => `'${id}'`)
  .join(", ");

/** Idempotent cleanup, children before parents. Scoped to these three ids only. */
function buildCleanupSql(): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM atlas_product_curation        WHERE atlas_product_id IN (${PRODUCT_IDS});
-- Never seeded, but cleared anyway: a discharge row leaked by a prior run must not
-- change what this spec's legs observe.
DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_products                WHERE product_id IN (${PRODUCT_IDS});
DELETE FROM atlas_manufacturers           WHERE manufacturer_id = '${FIXTURE.manufacturerId}';
`.trim();
}

/** Parent-first inserts: manufacturer -> products -> the two curation rows. */
function buildSeedSql(): string {
  const f = FIXTURE;
  const h = f.held;
  const m = f.machineConfirmed;
  const product = (id: string, modelNumber: string): string =>
    `('${id}', '${f.manufacturerId}', 'vrla', 'telecom_dc', '${modelNumber}', 12.0, 100.0, 'block', NULL, '${SEED_ISO}', '${SEED_ISO}')`;
  return `
PRAGMA foreign_keys = OFF;

-- Seeded so all three fixtures are reachable by the EBATT-316 review grid, which
-- lists products by manufacturer. atlas_product_curation itself has NO FK to
-- atlas_products, so these parent rows are convenience, not a requirement.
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
  ${product(h.id, h.modelNumber)},
  ${product(m.id, m.modelNumber)};

-- HELD: every column populated, so byte-identity can be asserted across all 15.
-- CLEAN deliberately gets no curation row at all.
INSERT INTO atlas_product_curation
  (atlas_product_id, cell_count, length_mm, width_mm, height_mm, weight_kg,
   design_life_years, product_range, corrected_nominal_voltage,
   corrected_capacity_ah, chemistry_mapped, chemistry_confirmed, notes,
   updated_by, updated_at)
VALUES
  ('${h.id}', ${h.cellCount}, ${h.lengthMm}, ${h.widthMm}, ${h.heightMm},
   ${h.weightKg}, ${h.designLifeYears}, '${h.productRange}',
   ${h.correctedNominalVoltage}, ${h.correctedCapacityAh}, '${h.chemistryMapped}',
   ${h.chemistryConfirmed}, '${h.notes}', '${f.reviewerUpdatedBy}', '${h.updatedAt}'),
-- MACHINE_CONFIRMED: updated_by IS the machine, so the ownership guard will not fire.
-- Whether chemistry_confirmed / chemistry_mapped / corrected_* survive the re-run is
-- then a property of the DO UPDATE SET list alone.
  ('${m.id}', ${m.cellCount}, NULL, NULL, NULL, NULL, NULL, NULL,
   ${m.correctedNominalVoltage}, ${m.correctedCapacityAh}, '${m.chemistryMapped}',
   ${m.chemistryConfirmed}, '${m.notes}', '${f.machineUpdatedBy}', '${m.updatedAt}');
`.trim();
}

interface CurationReadback {
  atlas_product_id: string;
  updated_by: string;
  chemistry_confirmed: number;
  cell_count: number | null;
}
interface ProductReadback {
  product_id: string;
}

/** Runs one SQL batch. Throws after echoing wrangler's stderr so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-493-seed-"));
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

/** Throws unless all three products exist. */
function verifyProductReadback(json: string): void {
  const rows = parseD1Rows<ProductReadback>(json);
  assert(
    rows.length === 3,
    `product readback expected 3 rows, got ${rows.length}`,
  );
  for (const id of [
    FIXTURE.clean.id,
    FIXTURE.held.id,
    FIXTURE.machineConfirmed.id,
  ]) {
    assert(
      rows.some((r) => r.product_id === id),
      `product ${id} missing from readback`,
    );
  }
}

/** Throws unless CLEAN holds no row and the other two hold exactly the seeded one. */
function verifyCurationReadback(json: string): void {
  const rows = parseD1Rows<CurationReadback>(json);
  const clean = rows.filter((r) => r.atlas_product_id === FIXTURE.clean.id);
  const held = rows.filter((r) => r.atlas_product_id === FIXTURE.held.id);
  const machine = rows.filter(
    (r) => r.atlas_product_id === FIXTURE.machineConfirmed.id,
  );
  assert(
    clean.length === FIXTURE.clean.expectedStartRowCount,
    `${FIXTURE.clean.modelNumber} expected ${FIXTURE.clean.expectedStartRowCount} curation rows, got ${clean.length}`,
  );
  assert(
    held.length === FIXTURE.held.expectedStartRowCount,
    `${FIXTURE.held.modelNumber} expected ${FIXTURE.held.expectedStartRowCount} curation rows, got ${held.length}`,
  );
  assert(
    held[0]?.updated_by === FIXTURE.reviewerUpdatedBy,
    `${FIXTURE.held.modelNumber} updated_by expected "${FIXTURE.reviewerUpdatedBy}", got "${held[0]?.updated_by}"`,
  );
  assert(
    machine.length === FIXTURE.machineConfirmed.expectedStartRowCount,
    `${FIXTURE.machineConfirmed.modelNumber} expected ${FIXTURE.machineConfirmed.expectedStartRowCount} curation rows, got ${machine.length}`,
  );
  assert(
    machine[0]?.updated_by === FIXTURE.machineUpdatedBy,
    `${FIXTURE.machineConfirmed.modelNumber} updated_by expected "${FIXTURE.machineUpdatedBy}", got "${machine[0]?.updated_by}"`,
  );
  assert(
    Number(machine[0]?.chemistry_confirmed) === 1,
    `${FIXTURE.machineConfirmed.modelNumber} chemistry_confirmed expected 1, got ${machine[0]?.chemistry_confirmed}`,
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-493 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  verifyProductReadback(
    runD1(
      `SELECT product_id FROM atlas_products WHERE product_id IN (${PRODUCT_IDS}) ORDER BY product_id;`,
      "readback-products",
      ["--json"],
    ),
  );
  verifyCurationReadback(
    runD1(
      `SELECT atlas_product_id, updated_by, chemistry_confirmed, cell_count FROM atlas_product_curation WHERE atlas_product_id IN (${PRODUCT_IDS}) ORDER BY atlas_product_id;`,
      "readback-curation",
      ["--json"],
    ),
  );
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   manufacturerId = ${FIXTURE.manufacturerId}`);
  console.log(
    `[seed]   ${FIXTURE.clean.modelNumber} (id=${FIXTURE.clean.id}) — no curation row, writable by the machine path`,
  );
  console.log(
    `[seed]   ${FIXTURE.held.modelNumber} (id=${FIXTURE.held.id}) — updated_by='${FIXTURE.reviewerUpdatedBy}', all 15 columns populated`,
  );
  console.log(
    `[seed]   ${FIXTURE.machineConfirmed.modelNumber} (id=${FIXTURE.machineConfirmed.id}) — updated_by='${FIXTURE.machineUpdatedBy}', chemistry_confirmed=1`,
  );
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (
  process.argv[1] &&
  /seed-ebatt-493-curation-prefill-e2e(\.ts)?$/.test(process.argv[1])
) {
  main();
}
