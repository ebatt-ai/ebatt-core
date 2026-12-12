/**
 * Seed for the EBATT-443 §8.A selection-EODV runtime acceptance probe.
 *
 * ============================================================================
 * WHY THIS FILE EXISTS AT ALL
 * ============================================================================
 *
 * CI's local D1 has ZERO rows in `batteries`. The catalogue is populated only by
 * `scripts/import-batteries.ts`, which reads an xlsx from a SIBLING repo that
 * does not exist in CI, and no migration carries an `INSERT INTO batteries`.
 *
 * Against an empty catalogue `/api/v1/batteries/select` returns through
 * `emptyResult` (`selection-engine.ts:348-357`) with `excluded: []`. A probe that
 * only asserted `result.metadata.endVoltagePerCell` would still go green — and
 * would go green identically if the selection engine were deleted. That is a
 * VACUOUS gate. This seed exists so the §8.A legs assert an observable
 * BEHAVIOUR difference instead of an echoed input.
 *
 * ============================================================================
 * THE DIFFERENTIAL, AND THE ARITHMETIC BEHIND IT
 * ============================================================================
 *
 * `EODV-VRLA-DIFFERENTIAL` publishes 80 A at 1.85 V/cell and 120 A at
 * 1.75 V/cell, both at 60 min. The probe posts:
 *
 *   requiredCapacityAh 100, systemVoltage 48, dischargeTimeMinutes 60,
 *   peakCurrentA 100
 *
 * so, for a 12 V / 100 Ah fixture:
 *   stringsInParallel  = ceil(100 / 100)          = 1   (computeConfiguration)
 *   requiredCurrentA   = peakCurrentA / strings   = 100 (DEFAULT_REQUIRED_CURRENT_RESOLVER
 *                                                        === requiredCurrentPerString)
 *
 * 80 A < 100 A → `inadequate` at the NEW 1.85 default → the row lands in
 * `result.excluded[]` with cause `discharge_below_required`.
 * 120 A ≥ 100 A → `adequate` at the pre-EBATT-443 1.75 → the row is RANKED.
 *
 * One battery, one request, two outcomes decided solely by which end voltage the
 * engine resolved. That is what makes "the default moved" falsifiable on the
 * live edge rather than a restatement of the request. The arithmetic above is
 * pinned in `src/__tests__/scripts/ebatt-443-gate-wiring.test.ts` so it cannot
 * drift silently if `computeConfiguration` or the resolver changes.
 *
 * `EODV-VRLA-CONTROL` publishes 200 A at BOTH voltages: adequate either way, so
 * it is ranked on both legs and proves the engine really queried the fixtures
 * (the non-vacuity witness) independently of the differential's verdict.
 *
 * `EODV-LFP-SENTINEL` publishes rates ONLY at `end_voltage_vpc = 0.0`. That
 * reproduces the real catalogue condition `LITHIUM_EODV_SENTINEL = 0`
 * (`discharge-rules.ts:21`): all 242 LiFePO4 rows sit at 0, so a lookup at the
 * adjudicated 2.80 V/cell finds rows for the battery but none at that voltage →
 * `basis: "no-rates-at-voltage"` (`discharge-adequacy.ts:161-166`), which is
 * exactly the Sprint 2 disclosure the probe's RA-3 leg reads back.
 *
 * ============================================================================
 * SCHEMA NOTES (the seed must satisfy the LIVE table, not migration 0003)
 * ============================================================================
 *
 * `migrations/0003_battery-tables.sql` is the ORIGINAL shape and is stale. The
 * live `batteries` table is 0003 plus:
 *   - `source_extraction_id`, `source_page_number` (0010) — nullable, omitted
 *   - `tenant_id TEXT NOT NULL DEFAULT 'ebatt'` (0043) — set EXPLICITLY below;
 *     `getBatteries` filters `b.tenant_id = ?` (`queries.ts:99`)
 *   - `source_atlas_product_id`, `deactivated_at` (0066) — omitted → NULL;
 *     `getBatteries` filters `b.deactivated_at IS NULL` (`queries.ts:104`)
 * Any other value for those two makes every fixture row INVISIBLE to the engine
 * and every leg fail for the wrong reason.
 *
 * `batteries` and `discharge_rates` are STRICT tables, so INTEGER columns take
 * integer literals. REAL columns accept an integer literal too — STRICT converts
 * it losslessly — so the amps below interpolate the fixture numbers verbatim
 * rather than concatenating a `.0` that a future fractional rate would break.
 * The fixed literals are still written `12.0` / `100.0` to read as REAL.
 *
 * IDs are explicit and in the 443xxxx band so the fixture is deletable by id and
 * cannot collide with an imported catalogue row on a developer's local D1.
 *
 * Usage (tester / CI):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-443-eodv-e2e.ts
 *
 * Auth is NOT seeded here: the probe reuses the session
 * `scripts/seed-design-studio-e2e.ts` forges (tenant + user + user_sessions),
 * which the same workflow already runs. Minting a second identity would be a
 * second thing to keep in sync for no gain.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name
 *  (EBATT-344 — same rationale as scripts/seed-design-studio-e2e.ts:45-48). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/**
 * Deterministic fixture identifiers AND the request shape they were sized for.
 *
 * The request numbers live HERE, not in the probe, because they are not free
 * parameters: `requiredCapacityAh` and `peakCurrentA` are what put the
 * differential fixture's per-string requirement at exactly 100 A, between its
 * 80 A (1.85 V/cell) and 120 A (1.75 V/cell) published rates. Splitting the
 * fixture from the arithmetic that makes it a differential is how such a pair
 * silently stops testing anything.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 4430000,
  manufacturerName: "EBATT-443 Fixture Co",

  /** Inadequate at 1.85 V/cell, adequate at 1.75 V/cell. The whole point. */
  differential: {
    id: 4430001,
    modelName: "EODV-VRLA-DIFFERENTIAL",
    chemistry: "VRLA",
  },
  /** Adequate at both voltages — the non-vacuity witness. */
  control: {
    id: 4430002,
    modelName: "EODV-VRLA-CONTROL",
    chemistry: "VRLA",
  },
  /** Rates only at the LITHIUM_EODV_SENTINEL 0 → "no-rates-at-voltage" at 2.8. */
  lithium: {
    id: 4430003,
    modelName: "EODV-LFP-SENTINEL",
    chemistry: "LiFePO4",
  },

  /** Request shape. See the header for the derivation. */
  request: {
    requiredCapacityAh: 100,
    systemVoltage: 48,
    dischargeTimeMinutes: 60,
    peakCurrentA: 100,
    // EBATT-956 Sprint 2: probe requests spread this fixture and assume a
    // 60-minute peak check; state it rather than relying on the 1-minute default.
    peakDurationMinutes: 60,
    /** Widened from the default 5 so the ranked list is not truncated. */
    maxResults: 10,
  },

  /** Published rates, mirrored here so the probe can name them in a failure. */
  rates: {
    differentialAt185A: 80,
    differentialAt175A: 120,
    controlA: 200,
  },
} as const;

/** Every fixture battery id, child-first deletion order friendly. */
const BATTERY_IDS = [
  FIXTURE.differential.id,
  FIXTURE.control.id,
  FIXTURE.lithium.id,
] as const;

/**
 * Idempotent cleanup of any prior run, child-first (discharge_rates references
 * batteries, batteries references manufacturers) so the batch is FK-safe
 * regardless of enforcement.
 *
 * The manufacturer is deleted by id OR name: `manufacturers.name` is UNIQUE, so
 * a row left behind under a different id by an earlier edit would make the
 * INSERT below fail rather than silently reuse it.
 */
function buildCleanupSql(): string {
  const ids = BATTERY_IDS.join(", ");
  return `
DELETE FROM discharge_rates WHERE battery_id IN (${ids});
DELETE FROM batteries       WHERE id IN (${ids});
DELETE FROM manufacturers   WHERE id = ${FIXTURE.manufacturerId}
                               OR name = '${FIXTURE.manufacturerName}';
`.trim();
}

/** The deterministic seed batch. Runs AFTER cleanup, so it only inserts. */
function buildSeedSql(): string {
  const f = FIXTURE;
  return `
-- Manufacturer (FK target of batteries.manufacturer_id). Global reference data:
-- migration 0043 put tenant scoping on the battery side only, so there is no
-- tenant_id column here.
INSERT INTO manufacturers (id, name, country)
VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX');

-- 12 V monoblocs: findCompatibleVoltages(48) returns [2, 3.2, 6, 12], so a
-- 48 V request accepts these and computeConfiguration gives 4 cells in series.
-- 100 Ah against a 100 Ah requirement gives exactly 1 string in parallel, which
-- is what fixes the per-string current requirement at peakCurrentA / 1.
INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  (${f.differential.id}, ${f.manufacturerId}, '${f.differential.modelName}',
   'EBATT-443 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10,
   '${f.tenantId}'),
  (${f.control.id}, ${f.manufacturerId}, '${f.control.modelName}',
   'EBATT-443 §8.A', 'VRLA', 12.0, 6, 100.0, 31.0, 330, 173, 220, 10,
   '${f.tenantId}'),
  (${f.lithium.id}, ${f.manufacturerId}, '${f.lithium.modelName}',
   'EBATT-443 §8.A', 'LiFePO4', 12.0, 4, 100.0, 12.0, 330, 173, 220, 15,
   '${f.tenantId}');

-- The differential: 80 A at the ADJUDICATED 1.85 V/cell default (below the
-- 100 A per-string requirement → inadequate → excluded), 120 A at the
-- pre-EBATT-443 1.75 (above it → adequate → ranked). Both published at exactly
-- 60 min so the lookup basis is "exact" and the gate admits it
-- (GATE_ELIGIBLE_BASES, discharge-adequacy.ts:237-240).
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
VALUES
  (${f.differential.id}, 1.85, 60, ${f.rates.differentialAt185A}),
  (${f.differential.id}, 1.75, 60, ${f.rates.differentialAt175A}),
  -- The control clears 100 A at either voltage, so its verdict is invariant to
  -- the default. It is what distinguishes "the engine ranked nothing" from
  -- "the fixture was never seeded".
  (${f.control.id}, 1.85, 60, ${f.rates.controlA}),
  (${f.control.id}, 1.75, 60, ${f.rates.controlA}),
  -- LITHIUM_EODV_SENTINEL: the catalogue's only lithium end-voltage key is 0,
  -- so a lookup at 2.8 finds the battery but no rows at that voltage.
  (${f.lithium.id}, 0.0, 60, 150.0);
`.trim();
}

/**
 * Execute one SQL batch against the local D1. Throws on failure after echoing
 * wrangler's stderr — a swallowed INSERT failure would leave the probe asserting
 * against an empty catalogue, which is the exact vacuous-pass this seed exists
 * to prevent.
 */
function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-443-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    execFileSync(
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
      ],
      { stdio: ["ignore", "inherit", "pipe"] },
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

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-443 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(
    `[seed]   ${FIXTURE.differential.modelName} (id=${FIXTURE.differential.id}) ` +
      `— ${FIXTURE.rates.differentialAt185A}A @1.85 V/cell, ` +
      `${FIXTURE.rates.differentialAt175A}A @1.75 V/cell`,
  );
  console.log(
    `[seed]   ${FIXTURE.control.modelName} (id=${FIXTURE.control.id}) ` +
      `— ${FIXTURE.rates.controlA}A at both voltages`,
  );
  console.log(
    `[seed]   ${FIXTURE.lithium.modelName} (id=${FIXTURE.lithium.id}) ` +
      "— rates only at the 0 V/cell lithium sentinel",
  );
  console.log(
    `[seed] the probe posts requiredCapacityAh=${FIXTURE.request.requiredCapacityAh}, ` +
      `peakCurrentA=${FIXTURE.request.peakCurrentA} → 1 string → 100A required per string.`,
  );
}

// Run the seed only when invoked directly (tsx), NOT when the probe or a unit
// test imports FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-443-eodv-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
