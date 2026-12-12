/**
 * Unit tests for `listBenchmarks` — EBATT-227 Sprint 1.
 *
 * D1 mock pattern mirrors `src/__tests__/cabinet-queries.test.ts:58`.
 */
import { describe, it, expect, vi } from 'vitest';
import { listBenchmarks } from '@/lib/hybrid-calculator/cost-model/queries';
import type { CostBenchmarkRow } from '@/lib/hybrid-calculator/cost-model/cost-data-types';

const auNswPv: CostBenchmarkRow = {
  id: 'cb-au-nsw-pv-csiro2025',
  country_code: 'AU',
  region_code: 'NSW',
  technology: 'solar_pv_kwp',
  cost_per_unit: 1100,
  unit: 'AUD/kWp',
  currency: 'AUD',
  source: 'CSIRO_GENCOST_2025',
  effective_date: '2025-07-01',
  expires_at: null,
  confidence: 'high',
};

const auNationalPv: CostBenchmarkRow = {
  ...auNswPv,
  id: 'cb-au-na-pv-csiro2025',
  region_code: null,
  cost_per_unit: 1150,
};

const auNationalLfp: CostBenchmarkRow = {
  ...auNationalPv,
  id: 'cb-au-na-lfp-csiro2025',
  technology: 'battery_lfp_kwh',
  cost_per_unit: 700,
  unit: 'AUD/kWh',
};

const fjNationalPv: CostBenchmarkRow = {
  id: 'cb-fj-na-pv-irena2023',
  country_code: 'FJ',
  region_code: null,
  technology: 'solar_pv_kwp',
  cost_per_unit: 1800,
  unit: 'USD/kWp',
  currency: 'USD',
  source: 'IRENA_2023',
  effective_date: '2023-06-01',
  expires_at: null,
  confidence: 'low',
};

function createMockDB(results: CostBenchmarkRow[] = []) {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    all: vi.fn().mockResolvedValue({ results, success: true, meta: {} }),
    first: vi.fn().mockResolvedValue(results[0] ?? null),
  };
  return {
    db: { prepare: vi.fn().mockReturnValue(stmt) } as never,
    stmt,
  };
}

describe('listBenchmarks', () => {
  it('returns NSW + AU-national rows when regionCode is provided', async () => {
    const { db, stmt } = createMockDB([auNswPv, auNationalPv, auNationalLfp]);
    const rows = await listBenchmarks(db, { countryCode: 'AU', regionCode: 'NSW' });

    expect(stmt.bind).toHaveBeenCalledWith('AU', 'NSW');
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.id)).toContain('cb-au-nsw-pv-csiro2025');
    expect(rows.map((r) => r.id)).toContain('cb-au-na-pv-csiro2025');
  });

  it('returns national-only rows when regionCode is omitted', async () => {
    const { db, stmt } = createMockDB([fjNationalPv]);
    const rows = await listBenchmarks(db, { countryCode: 'FJ' });

    expect(stmt.bind).toHaveBeenCalledWith('FJ');
    expect(rows).toHaveLength(1);
    expect(rows[0].region_code).toBeNull();
  });

  it('returns an empty array when the country has no rows', async () => {
    const { db, stmt } = createMockDB([]);
    stmt.all.mockResolvedValue({ results: undefined, success: true, meta: {} });
    const rows = await listBenchmarks(db, { countryCode: 'ZZ' });
    expect(rows).toEqual([]);
  });

  it('uses the region+national SQL path when regionCode is supplied', async () => {
    const { db } = createMockDB([auNswPv, auNationalPv]);
    await listBenchmarks(db, { countryCode: 'AU', regionCode: 'NSW' });

    const sql = (db as unknown as { prepare: (s: string) => unknown })
      .prepare as ReturnType<typeof vi.fn>;
    const calledWith = sql.mock.calls[0][0] as string;
    expect(calledWith).toMatch(/region_code = \?/);
    expect(calledWith).toMatch(/region_code IS NULL/);
    // Region-specific rows ordered ahead of national rows.
    expect(calledWith).toMatch(/CASE WHEN region_code IS NULL THEN 1 ELSE 0 END/);
  });

  it('uses the national-only SQL path when regionCode is omitted', async () => {
    const { db } = createMockDB([auNationalPv]);
    await listBenchmarks(db, { countryCode: 'AU' });

    const sql = (db as unknown as { prepare: (s: string) => unknown })
      .prepare as ReturnType<typeof vi.fn>;
    const calledWith = sql.mock.calls[0][0] as string;
    expect(calledWith).toMatch(/country_code = \? AND region_code IS NULL/);
    expect(calledWith).not.toMatch(/region_code = \?/);
  });
});
