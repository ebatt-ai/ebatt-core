/**
 * Migration 0039 structural test (EBATT-227 Sprint 1).
 *
 * The eBatt.ai test suite runs against mocked D1 (no real sqlite); this
 * test asserts the migration SQL is well-formed. Real DDL application is
 * verified at deploy time by the Deployer running
 *   wrangler d1 execute ebatt-users-v4 --file=migrations/0039_cost-benchmarks.sql --remote
 * followed by `SELECT COUNT(*) FROM cost_benchmarks` (≥100 expected).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  process.cwd(),
  'migrations',
  '0039_cost-benchmarks.sql',
);
const sql = readFileSync(MIGRATION_PATH, 'utf-8');

const TECHNOLOGIES = [
  'solar_pv_kwp',
  'battery_lfp_kwh',
  'battery_vrla_kwh',
  'inverter_kw',
  'generator_diesel_kw',
  'bos_multiplier',
  'diesel_fuel_litre',
];

describe('migration 0039: cost_benchmarks table', () => {
  it('CHECK enum lists each of the 7 supported technology values', () => {
    for (const tech of TECHNOLOGIES) {
      expect(sql).toContain(`'${tech}'`);
    }
    // CHECK clause is wired up.
    expect(sql).toMatch(/technology TEXT NOT NULL CHECK \(technology IN \(/);
  });

  it('rejects an unknown technology by NOT listing it in the CHECK enum', () => {
    expect(sql).not.toContain("'wind_turbine_kw'");
    expect(sql).not.toContain("'hydrogen_kg'");
  });

  it('declares a UNIQUE composite on (country_code, region_code, technology, source)', () => {
    expect(sql).toMatch(
      /UNIQUE\(\s*country_code\s*,\s*region_code\s*,\s*technology\s*,\s*source\s*\)/,
    );
  });

  it('creates idx_cost_benchmarks_lookup on (country_code, technology)', () => {
    expect(sql).toMatch(
      /CREATE INDEX idx_cost_benchmarks_lookup ON cost_benchmarks\(country_code, technology\)/,
    );
  });

  it('creates idx_cost_benchmarks_region as a partial index where region_code IS NOT NULL', () => {
    expect(sql).toMatch(
      /CREATE INDEX idx_cost_benchmarks_region ON cost_benchmarks\(country_code, region_code, technology\)\s*\n?\s*WHERE region_code IS NOT NULL/,
    );
  });

  it('seeds ≥100 rows (target ~110 across 12 countries)', () => {
    // Each row line begins with two-space indent + open paren + tick.
    const rowLines = sql.match(/^  \('cb-/gm) ?? [];
    expect(rowLines.length).toBeGreaterThanOrEqual(100);
  });

  it('covers AU/NSW + AU/national + NZ/NI + NZ/national + FJ/national', () => {
    // AU NSW (state-level CSIRO row).
    expect(sql).toMatch(/'AU',\s*'NSW',\s*'solar_pv_kwp'/);
    // AU national (region_code NULL).
    expect(sql).toMatch(/'AU',\s*NULL,\s*'solar_pv_kwp'/);
    // NZ North Island (state-level MBIE row).
    expect(sql).toMatch(/'NZ',\s*'NI',\s*'solar_pv_kwp'/);
    // NZ national.
    expect(sql).toMatch(/'NZ',\s*NULL,\s*'solar_pv_kwp'/);
    // FJ national (Pacific Islands national-only).
    expect(sql).toMatch(/'FJ',\s*NULL,\s*'solar_pv_kwp'/);
  });
});
