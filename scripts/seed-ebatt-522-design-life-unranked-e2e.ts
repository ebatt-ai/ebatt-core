/**
 * Seed for the EBATT-522 §8.A design-life probe: four 12 V NiCd rows that rank differently with
 * and without a design-life term (SPEC §4.6). NiCd because no other seed writes it, so the
 * EBATT-515 (VLA) and EBATT-509/500/443 (VRLA/LiFePO4) candidate sets are untouched. LOCAL/CI ONLY.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";

export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 5220000,
  manufacturerName: "EBATT-522 Fixture Co",
  productRange: "EBATT-522 §8.A",
  /** 12 V NiCd block: 120 Ah / 30 kg = 48 Wh/kg, 12-year life. 20 % margin at 100 Ah: full capacity-fit marks. */
  shortLife: { id: 5220001, modelName: "EBATT522-SHORT-12Y", nominalVoltage: 12.0, cellCount: 10, capacityAh: 120, weightKg: 30, designLifeYears: 12 },
  /** THE PAIR with shortLife: every scored input identical, ONLY the design life differs. */
  longLife: { id: 5220002, modelName: "EBATT522-LONG-25Y", nominalVoltage: 12.0, cellCount: 10, capacityAh: 120, weightKg: 30, designLifeYears: 25 },
  /** longLife's Wh/kg and life at 200 Ah: 100 % margin, capacity fit 58.82. */
  longLifeOversize: { id: 5220003, modelName: "EBATT522-LONG-25Y-OVERSIZE", nominalVoltage: 12.0, cellCount: 10, capacityAh: 200, weightKg: 50, designLifeYears: 25 },
  /** longLife at 24 kg (60 Wh/kg): differs from longLife ONLY in weight. */
  longLifeLight: { id: 5220004, modelName: "EBATT522-LONG-25Y-LIGHT", nominalVoltage: 12.0, cellCount: 10, capacityAh: 120, weightKg: 24, designLifeYears: 25 },
  /** The request the rows were sized for (§4.6). No peakCurrentA, deliberately. */
  request: { requiredCapacityAh: 100, systemVoltage: 48, chemistry: "NiCd", dischargeTimeMinutes: 60, maxResults: 10 },
} as const;

export const FIXTURE_ROWS = [FIXTURE.shortLife, FIXTURE.longLife, FIXTURE.longLifeOversize, FIXTURE.longLifeLight] as const;

/** Not load-bearing: no scoring term reads dimensions. Exported so vitest builds identical rows. */
export const DIMENSIONS_MM = { length: 380, width: 175, height: 290 } as const;

/** Child-first, FK-safe. Manufacturer by id OR name: `manufacturers.name` is UNIQUE. */
export function buildCleanupSql(): string {
  const ids = FIXTURE_ROWS.map((r) => r.id).join(", ");
  return `
DELETE FROM discharge_rates WHERE battery_id IN (${ids});
DELETE FROM batteries WHERE id IN (${ids}) OR manufacturer_id = ${FIXTURE.manufacturerId};
DELETE FROM manufacturers WHERE id = ${FIXTURE.manufacturerId} OR name = '${FIXTURE.manufacturerName}';
`.trim();
}

/** VALUES generated from FIXTURE_ROWS (life is per row), so seeded and asserted literals cannot drift. No discharge_rates. */
export function buildSeedSql(): string {
  const f = FIXTURE;
  const dims = `${DIMENSIONS_MM.length}, ${DIMENSIONS_MM.width}, ${DIMENSIONS_MM.height}`;
  const values = FIXTURE_ROWS.map(
    (r) =>
      `(${r.id}, ${f.manufacturerId}, '${r.modelName}', '${f.productRange}', 'NiCd', ` +
      `${r.nominalVoltage}, ${r.cellCount}, ${r.capacityAh}, ${r.weightKg}, ` +
      `${dims}, ${r.designLifeYears}, '${f.tenantId}')`,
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
  deactivated_at: number | null; nominal_voltage: number; weight_kg: number | null; design_life_years: number | null };

/** Runs one SQL batch. Throws on failure after echoing wrangler's stderr, so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const file = join(mkdtempSync(join(tmpdir(), "ebatt-522-seed-")), `${label}.sql`);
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

/** Throws unless all four rows come back, incl. the design_life_years column this fixture varies. */
function verifyBatteryReadback(json: string): void {
  const parsed = JSON.parse(json);
  const rows: BatteryRow[] = Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
  assert(rows.length === FIXTURE_ROWS.length, `battery readback expected ${FIXTURE_ROWS.length} rows, got ${rows.length}`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const expected of FIXTURE_ROWS) {
    const row = byId.get(expected.id);
    assert(!!row, `battery readback missing id=${expected.id}`);
    assert(row!.model_name === expected.modelName, `id=${expected.id} model_name mismatch: "${row!.model_name}"`);
    assert(row!.chemistry === "NiCd", `id=${expected.id} chemistry expected NiCd, got "${row!.chemistry}"`);
    assert(row!.tenant_id === FIXTURE.tenantId, `id=${expected.id} tenant_id mismatch: "${row!.tenant_id}"`);
    assert(row!.deactivated_at === null, `id=${expected.id} deactivated_at expected NULL, got ${row!.deactivated_at}`);
    assert(Number(row!.nominal_voltage) === expected.nominalVoltage, `id=${expected.id} nominal_voltage expected ${expected.nominalVoltage}, got ${row!.nominal_voltage}`);
    assert(Number(row!.weight_kg) === expected.weightKg, `id=${expected.id} weight_kg expected ${expected.weightKg}, got ${row!.weight_kg}`);
    assert(Number(row!.design_life_years) === expected.designLifeYears, `id=${expected.id} design_life_years expected ${expected.designLifeYears}, got ${row!.design_life_years}`);
  }
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-522 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  const ids = FIXTURE_ROWS.map((r) => r.id).join(", ");
  verifyBatteryReadback(runD1(`SELECT id, model_name, chemistry, tenant_id, deactivated_at, nominal_voltage, weight_kg, design_life_years FROM batteries WHERE id IN (${ids}) ORDER BY id;`, "readback-batteries", ["--json"]));
  for (const r of FIXTURE_ROWS) console.log(`[seed] seeded ${r.modelName} (id=${r.id}) — ${(r.capacityAh * r.nominalVoltage) / r.weightKg} Wh/kg, ${r.designLifeYears} y`);
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-522-design-life-unranked-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
