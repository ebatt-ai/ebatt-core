/**
 * Seed for the EBATT-515 §8.A Wh/kg probe: four VLA rows that score differently
 * under Ah/kg than under Wh/kg (derivation: EBATT-515 SPEC §4.5). Two isolations
 * keep the probe set-independent: VLA, not VRLA, so no row enters EBATT-509 RA-3's
 * or EBATT-500 RA-1b/c's candidate set; and the request's `requiredCapacityAh: 8`
 * gives the selector a [0.8, 40] Ah candidate window, which excludes every
 * EverExceed OPzS row (migration 0107's smallest is 59 Ah) while admitting all
 * four fixtures. LOCAL/CI ONLY.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-515-wh-per-kg-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";

export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 5150000,
  manufacturerName: "EBATT-515 Fixture Co",
  productRange: "EBATT-515 §8.A",
  /** 2 V cell: 10 Ah × 2 V / 0.8 kg = 25 Wh/kg (12.5 Ah/kg). */
  cellEqual: { id: 5150001, modelName: "EBATT515-CELL-2V-25WHKG", nominalVoltage: 2.0, cellCount: 1, capacityAh: 10, weightKg: 0.8 },
  /** 12 V block: 5 Ah × 12 V / 2.4 kg = 25 Wh/kg (2.08 Ah/kg). THE PAIR with cellEqual. */
  blockEqual: { id: 5150002, modelName: "EBATT515-BLOCK-12V-25WHKG", nominalVoltage: 12.0, cellCount: 6, capacityAh: 5, weightKg: 2.4 },
  /** 2 V cell: 6 Ah × 2 V / 0.6 kg = 20 Wh/kg (10 Ah/kg). The Wh/kg floor. */
  cellLow: { id: 5150003, modelName: "EBATT515-CELL-2V-20WHKG", nominalVoltage: 2.0, cellCount: 1, capacityAh: 6, weightKg: 0.6 },
  /** 12 V block: 8 Ah × 12 V / 3.2 kg = 30 Wh/kg (2.5 Ah/kg). The Wh/kg ceiling. */
  blockHigh: { id: 5150004, modelName: "EBATT515-BLOCK-12V-30WHKG", nominalVoltage: 12.0, cellCount: 6, capacityAh: 8, weightKg: 3.2 },
  /**
   * The request the rows were sized for (see §4.5). No peakCurrentA, deliberately.
   * 8 Ah sets the candidate window to [0.8, 40] Ah: every OPzS model (>= 59 Ah) is
   * excluded, so the four fixtures are the whole candidate set.
   */
  request: { requiredCapacityAh: 8, systemVoltage: 48, chemistry: "VLA", dischargeTimeMinutes: 60, maxResults: 10 },
} as const;

export const FIXTURE_ROWS = [FIXTURE.cellEqual, FIXTURE.blockEqual, FIXTURE.cellLow, FIXTURE.blockHigh] as const;

/** Not load-bearing: no scoring term reads dimensions. One OPzS-class set for every row. */
const DIMENSIONS_SQL = "272, 205, 347";
/** Equal on every row, so the design-life term is 100 for all four and cannot confound diagnostics. */
const DESIGN_LIFE_YEARS = 20;

/** Child-first, FK-safe. Manufacturer by id OR name: `manufacturers.name` is UNIQUE. */
export function buildCleanupSql(): string {
  const ids = FIXTURE_ROWS.map((r) => r.id).join(", ");
  return `
DELETE FROM discharge_rates WHERE battery_id IN (${ids});
DELETE FROM batteries WHERE id IN (${ids}) OR manufacturer_id = ${FIXTURE.manufacturerId};
DELETE FROM manufacturers WHERE id = ${FIXTURE.manufacturerId} OR name = '${FIXTURE.manufacturerName}';
`.trim();
}

/** VALUES generated from FIXTURE_ROWS, so seeded and asserted literals cannot drift. No discharge_rates. */
export function buildSeedSql(): string {
  const f = FIXTURE;
  const values = FIXTURE_ROWS.map(
    (r) =>
      `(${r.id}, ${f.manufacturerId}, '${r.modelName}', '${f.productRange}', 'VLA', ` +
      `${r.nominalVoltage}, ${r.cellCount}, ${r.capacityAh}, ${r.weightKg}, ` +
      `${DIMENSIONS_SQL}, ${DESIGN_LIFE_YEARS}, '${f.tenantId}')`,
  ).join(",\n  ");
  return `
INSERT INTO manufacturers (id, name, country) VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX');
INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  ${values};
`.trim();
}

type BatteryRow = { id: number; model_name: string; chemistry: string; tenant_id: string;
  deactivated_at: number | null; nominal_voltage: number; weight_kg: number | null };

/** Runs one SQL batch. Throws on failure after echoing wrangler's stderr, so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const file = join(mkdtempSync(join(tmpdir(), "ebatt-515-seed-")), `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  const args = ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file, ...extraArgs];
  try {
    return execFileSync("npx", args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  } catch (err: unknown) {
    const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr ?? "") : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[seed] ${msg}`);
}

/** Throws unless all four rows come back, incl. the Wh/kg-discriminating voltage and weight columns. */
function verifyBatteryReadback(json: string): void {
  const parsed = JSON.parse(json);
  const rows: BatteryRow[] = Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
  assert(rows.length === FIXTURE_ROWS.length, `battery readback expected ${FIXTURE_ROWS.length} rows, got ${rows.length}`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const expected of FIXTURE_ROWS) {
    const row = byId.get(expected.id);
    assert(!!row, `battery readback missing id=${expected.id}`);
    assert(row!.model_name === expected.modelName, `id=${expected.id} model_name mismatch: "${row!.model_name}"`);
    assert(row!.chemistry === "VLA", `id=${expected.id} chemistry expected VLA, got "${row!.chemistry}"`);
    assert(row!.tenant_id === FIXTURE.tenantId, `id=${expected.id} tenant_id mismatch: "${row!.tenant_id}"`);
    assert(row!.deactivated_at === null, `id=${expected.id} deactivated_at expected NULL, got ${row!.deactivated_at}`);
    assert(Number(row!.nominal_voltage) === expected.nominalVoltage, `id=${expected.id} nominal_voltage expected ${expected.nominalVoltage}, got ${row!.nominal_voltage}`);
    assert(Number(row!.weight_kg) === expected.weightKg, `id=${expected.id} weight_kg expected ${expected.weightKg}, got ${row!.weight_kg}`);
  }
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-515 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  const ids = FIXTURE_ROWS.map((r) => r.id).join(", ");
  verifyBatteryReadback(runD1(`SELECT id, model_name, chemistry, tenant_id, deactivated_at, nominal_voltage, weight_kg FROM batteries WHERE id IN (${ids}) ORDER BY id;`, "readback-batteries", ["--json"]));
  for (const r of FIXTURE_ROWS) console.log(`[seed] seeded ${r.modelName} (id=${r.id}) — ${(r.capacityAh * r.nominalVoltage) / r.weightKg} Wh/kg`);
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-515-wh-per-kg-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
