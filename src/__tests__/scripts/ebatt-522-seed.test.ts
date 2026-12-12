/**
 * EBATT-522 Sprint 1 — invariants for `scripts/seed-ebatt-522-design-life-unranked-e2e.ts`.
 * Oracle: inline arithmetic on the fixture's own fields, never an engine scoring function.
 * Pure-string only (no D1/wrangler): the seed's argv guard (case 7) keeps the import inert.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE, FIXTURE_ROWS, buildSeedSql, buildCleanupSql } from "../../../scripts/seed-ebatt-522-design-life-unranked-e2e";
import { MAX_PARALLEL_STRINGS_HEURISTIC, MAX_PRACTICAL_STRINGS } from "@/lib/batteries/selection-schemas";
import { findCompatibleVoltages } from "@/lib/batteries/selection-engine";

type Row = (typeof FIXTURE_ROWS)[number];
const { shortLife, longLife, longLifeOversize, longLifeLight, request } = FIXTURE;
const R = request.requiredCapacityAh;
const whPerKg = (r: Row): number => (r.capacityAh * r.nominalVoltage) / r.weightKg;
const marginPct = (r: Row): number => ((r.capacityAh * Math.ceil(R / r.capacityAh) - R) / R) * 100;

describe("EBATT-522 seed — design-life-discriminating NiCd fixture", () => {
  it("1. the short/long pair differs ONLY in design life, and each row's own life reaches the seed SQL", () => {
    for (const k of ["nominalVoltage", "cellCount", "capacityAh", "weightKg"] as const) expect(shortLife[k], k).toBe(longLife[k]);
    expect(shortLife.designLifeYears).toBeLessThan(longLife.designLifeYears);
    const tuples = buildSeedSql().split("\n").filter((l) => /^\s*\(522000[1-9], /.test(l));
    const idAndLife = tuples.map((t) => t.match(/^\s*\((\d+), .*, (\d+), 'ebatt'\)/)?.slice(1).map(Number));
    expect(idAndLife).toEqual(FIXTURE_ROWS.map((r) => [r.id, r.designLifeYears]));
  });

  it("2. the oversize row loses to shortLife ONLY on capacity fit", () => {
    expect([whPerKg(shortLife), whPerKg(longLifeOversize)]).toEqual([48, 48]);
    for (const r of [shortLife, longLifeOversize]) expect(Math.ceil(R / r.capacityAh), r.modelName).toBe(1);
    expect(marginPct(shortLife)).toBeGreaterThanOrEqual(10);
    expect(marginPct(shortLife)).toBeLessThanOrEqual(30);
    expect(marginPct(longLifeOversize)).toBeGreaterThan(30);
  });

  it("3. the light row differs from longLife ONLY in weight", () => {
    for (const k of ["capacityAh", "nominalVoltage", "cellCount", "designLifeYears"] as const) expect(longLifeLight[k], k).toBe(longLife[k]);
    expect(longLifeLight.weightKg).toBeLessThan(longLife.weightKg);
    expect([whPerKg(longLife), whPerKg(longLifeLight)]).toEqual([48, 60]);
  });

  it("4. every row reaches scoring and stays ranked", () => {
    for (const r of FIXTURE_ROWS) {
      expect(r.capacityAh, r.modelName).toBeGreaterThanOrEqual(R / MAX_PARALLEL_STRINGS_HEURISTIC);
      expect(r.capacityAh, r.modelName).toBeLessThanOrEqual(R * 5);
      expect(Math.ceil(R / r.capacityAh), r.modelName).toBeLessThanOrEqual(MAX_PRACTICAL_STRINGS);
    }
    expect(request.maxResults).toBeGreaterThanOrEqual(FIXTURE_ROWS.length);
    expect("peakCurrentA" in request).toBe(false);
  });

  it("5. the 12 V rows fit a 48 V system", () => {
    const compatible = findCompatibleVoltages(request.systemVoltage);
    for (const r of FIXTURE_ROWS) expect(compatible, r.modelName).toContain(r.nominalVoltage);
  });

  it("6. chemistry isolation: NiCd only, so EBATT-515 (VLA) and EBATT-509/500/443 (VRLA, LiFePO4) candidate sets are untouched", () => {
    expect(request.chemistry).toBe("NiCd");
    const sql = buildSeedSql();
    expect(sql.match(/'NiCd'/g)).toHaveLength(FIXTURE_ROWS.length);
    for (const other of ["'VRLA'", "'VLA'", "'LiFePO4'"]) expect(sql).not.toContain(other);
  });

  it("7. idempotent and deletable: dedicated id band, child-first cleanup by id OR manufacturer/name", () => {
    for (const r of FIXTURE_ROWS) expect(r.id >= 5220001 && r.id <= 5220009, `id ${r.id} in band`).toBe(true);
    expect(FIXTURE.manufacturerId).toBe(5220000);
    const cleanup = buildCleanupSql();
    const rates = cleanup.indexOf("DELETE FROM discharge_rates");
    const batteries = cleanup.indexOf("DELETE FROM batteries WHERE id IN (5220001, 5220002, 5220003, 5220004) OR manufacturer_id = 5220000");
    const manufacturers = cleanup.indexOf("DELETE FROM manufacturers WHERE id = 5220000 OR name = 'EBATT-522 Fixture Co'");
    expect(rates).toBeGreaterThan(-1);
    expect(batteries).toBeGreaterThan(rates);
    expect(manufacturers).toBeGreaterThan(batteries);
    const source = readFileSync(join(process.cwd(), "scripts", "seed-ebatt-522-design-life-unranked-e2e.ts"), "utf8");
    expect(source).toContain("/seed-ebatt-522-design-life-unranked-e2e(\\.ts)?$/.test(process.argv[1])");
    expect(source).toContain('"--local"');
    expect(source).not.toMatch(/process\.env\.\w*LOCAL/);
  });
});
