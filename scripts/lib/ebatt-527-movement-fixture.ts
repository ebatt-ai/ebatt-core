/**
 * EBATT-527 §8.A fixture — part of the §8.A artefact with
 * scripts/verify-ebatt-527-movement-replay-runtime.ts, split out only to keep the probe under
 * the file-length gate. ONE constant, `FIXTURE_ROWS`, feeds both the seed SQL (the edge's D1)
 * and `fixtureCatalogue()` (the in-process replay), so the two sides cannot see different
 * numbers. LOCAL/CI D1 ONLY.
 *
 * Shape (SPEC §8.A): 30 `near_i` VRLA rows at distance 250·i below 50 000 Ah, alternating 2 V
 * cells and 12 V monoblocs, plus `far` at 60 000 Ah — the 31st by distance, so `slice(0, 30)`
 * cuts it for any request at 50 000 Ah. Every distance is distinct: no tie for D1's order.
 */
import type { Catalogue, CatalogueBattery, CatalogueRate } from "./catalogue-d1";

export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 5270000,
  manufacturerName: "EBATT-527 Fixture Co",
  productRange: "EBATT-527 §8.A",
  chemistry: "VRLA",
  designLifeYears: 20,
  /** Not load-bearing: no scoring term reads dimensions (as seed-ebatt-515-wh-per-kg-e2e.ts:36). */
  dimensionsMm: [272, 205, 347],
  endVoltageVpc: 1.85,
  durationMinutes: 480,
  requiredCapacityAh: 50000,
} as const;

export interface FixtureRow {
  id: number;
  modelName: string;
  capacityAh: number;
  nominalVoltage: number;
  cellCount: number;
  whPerKg: number;
  weightKg: number;
  /** Amps at 1.85 V/cell over 480 min; null = no rate row. */
  amps: number | null;
}

const NEAR_COUNT = 30;
const NEAR_STEP_AH = 250;
const HOURS_480_MIN = 8;
const CELL_2V = { nominalVoltage: 2, cellCount: 1 } as const;
const BLOCK_12V = { nominalVoltage: 12, cellCount: 6 } as const;
const round1 = (x: number): number => Math.round(x * 10) / 10;

function row(id: number, modelName: string, capacityAh: number, cell: { nominalVoltage: number; cellCount: number },
  whPerKg: number, amps: number | null): FixtureRow {
  return { id, modelName, capacityAh, ...cell, whPerKg, weightKg: round1((capacityAh * cell.nominalVoltage) / whPerKg), amps };
}

/** near_i: capacity 50 000 − 250·i; 2 V if i odd else 12 V; Wh/kg 18 + 0.5·(i mod 5); rates when i mod 3 ≠ 0. */
function near(i: number): FixtureRow {
  const capacityAh = FIXTURE.requiredCapacityAh - NEAR_STEP_AH * i;
  return row(FIXTURE.manufacturerId + i, `EBATT527-NEAR-${i}`, capacityAh, i % 2 === 1 ? CELL_2V : BLOCK_12V,
    18 + 0.5 * (i % 5), i % 3 === 0 ? null : capacityAh / HOURS_480_MIN);
}

export const FAR_ID = FIXTURE.manufacturerId + NEAR_COUNT + 1;
export const NEAR_30_ID = FIXTURE.manufacturerId + NEAR_COUNT;

export const FIXTURE_ROWS: readonly FixtureRow[] = [
  ...Array.from({ length: NEAR_COUNT }, (_, k) => near(k + 1)),
  row(FAR_ID, "EBATT527-FAR", 60000, CELL_2V, 30, 7500),
];

/** The replay's catalogue, from FIXTURE_ROWS (optionally a subset, for RA-2's counterfactual). */
export function fixtureCatalogue(rows: readonly FixtureRow[] = FIXTURE_ROWS): Catalogue {
  const [length_mm, width_mm, height_mm] = FIXTURE.dimensionsMm;
  const batteries: CatalogueBattery[] = rows.map((r) => ({
    id: r.id, manufacturer_id: FIXTURE.manufacturerId, manufacturer_name: FIXTURE.manufacturerName,
    tenant_id: FIXTURE.tenantId, deactivated_at: null, model_name: r.modelName, product_range: FIXTURE.productRange,
    chemistry: FIXTURE.chemistry, nominal_voltage: r.nominalVoltage, cell_count: r.cellCount,
    nominal_capacity_ah: r.capacityAh, weight_kg: r.weightKg, length_mm, width_mm, height_mm,
    design_life_years: FIXTURE.designLifeYears,
  }));
  const rates: CatalogueRate[] = rows.flatMap((r) => (r.amps === null ? [] : [{
    battery_id: r.id, end_voltage_vpc: FIXTURE.endVoltageVpc, duration_minutes: FIXTURE.durationMinutes, amps: r.amps,
  }]));
  return { batteries, rates };
}

const ids = (): string => FIXTURE_ROWS.map((r) => r.id).join(", ");

/** Child-first, FK-safe. Batteries by id OR manufacturer, manufacturer by id OR (UNIQUE) name. */
export function buildCleanupSql(): string {
  const f = FIXTURE;
  return [
    `DELETE FROM discharge_rates WHERE battery_id IN (${ids()});`,
    `DELETE FROM batteries WHERE id IN (${ids()}) OR manufacturer_id = ${f.manufacturerId};`,
    `DELETE FROM manufacturers WHERE id = ${f.manufacturerId} OR name = '${f.manufacturerName}';`,
  ].join("\n");
}

/** Every value is a number or a constant literal from FIXTURE / FIXTURE_ROWS; no request data. */
export function buildSeedSql(): string {
  const f = FIXTURE;
  const batteries = FIXTURE_ROWS.map((r) =>
    `(${r.id}, ${f.manufacturerId}, '${r.modelName}', '${f.productRange}', '${f.chemistry}', ${r.nominalVoltage}, ` +
    `${r.cellCount}, ${r.capacityAh}, ${r.weightKg}, ${f.dimensionsMm.join(", ")}, ${f.designLifeYears}, '${f.tenantId}')`);
  const rates = fixtureCatalogue().rates.map((r) =>
    `(${r.battery_id}, ${r.end_voltage_vpc}, ${r.duration_minutes}, ${r.amps})`);
  return [
    `INSERT INTO manufacturers (id, name, country) VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX');`,
    "INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,",
    "  nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id) VALUES",
    `  ${batteries.join(",\n  ")};`,
    "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES",
    `  ${rates.join(",\n  ")};`,
  ].join("\n");
}

/** Readback SQL: the columns the replay reads, so a seeding mistake shows here, not as an RA-1 diff. */
export function buildReadbackSql(): { batteries: string; rates: string } {
  return {
    batteries: `SELECT id, model_name, chemistry, tenant_id, deactivated_at, nominal_voltage, nominal_capacity_ah, weight_kg ` +
      `FROM batteries WHERE id IN (${ids()}) ORDER BY id;`,
    rates: `SELECT battery_id, end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id IN (${ids()}) ORDER BY battery_id;`,
  };
}
