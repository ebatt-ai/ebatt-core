/**
 * Unit tests for `resolveCostConfig` — EBATT-227 Sprint 2.
 *
 * 10 cases per SPEC §8.1.A. D1 mock pattern follows
 * `src/__tests__/cabinet-queries.test.ts:58`.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  resolveCostConfig,
  lookupVendorPrice,
  normaliseRegionCode,
} from '@/lib/hybrid-calculator/cost-model/cost-data-service';
import type { CostBenchmarkRow } from '@/lib/hybrid-calculator/cost-model/cost-data-types';

const auNswPv: CostBenchmarkRow = {
  id: 'cb-au-nsw-pv',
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
  id: 'cb-au-na-pv',
  region_code: null,
  cost_per_unit: 1150,
};

const auNationalLfp: CostBenchmarkRow = {
  ...auNationalPv,
  id: 'cb-au-na-lfp',
  technology: 'battery_lfp_kwh',
  cost_per_unit: 700,
  unit: 'AUD/kWh',
};

const auNationalGen: CostBenchmarkRow = {
  ...auNationalPv,
  id: 'cb-au-na-gen',
  technology: 'generator_diesel_kw',
  cost_per_unit: 800,
  unit: 'USD/kW',
  source: 'IRENA_2023',
  confidence: 'low',
};

function createMockDB(rows: CostBenchmarkRow[] = []) {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    all: vi.fn().mockResolvedValue({ results: rows, success: true, meta: {} }),
    first: vi.fn().mockResolvedValue(rows[0] ?? null),
  };
  const prepare = vi.fn().mockReturnValue(stmt);
  return { db: { prepare } as never, stmt, prepare };
}

function createMockKV(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const get = vi.fn(async (key: string, _type?: string) => {
    const raw = store.get(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  });
  const put = vi.fn(async (key: string, value: string, _opts?: unknown) => {
    store.set(key, value);
  });
  return { kv: { get, put } as never, store, get, put };
}

describe('resolveCostConfig', () => {
  // Case 1 — region row (layer 2) wins for AU/NSW.
  it('resolves PV cost from a region-specific row when one exists (AU/NSW)', async () => {
    const { db } = createMockDB([auNswPv, auNationalPv, auNationalLfp, auNationalGen]);
    const result = await resolveCostConfig(db, null, {
      countryCode: 'AU',
      regionCode: 'NSW',
      regionId: 'global',
      skipCache: true,
    });

    expect(result.config.pvCostPerKWp).toBe(1100);
    const pvAttr = result.attributions.find((a) => a.field === 'pvCostPerKWp');
    expect(pvAttr).toMatchObject({
      layer: 'country',
      source: 'CSIRO_GENCOST_2025',
      rowId: 'cb-au-nsw-pv',
    });
  });

  // Case 2 — national row (layer 3) wins for AU when regionCode missing.
  it('falls through from layer 2 to layer 3 when no region row matches', async () => {
    const { db } = createMockDB([auNationalPv, auNationalLfp, auNationalGen]);
    const result = await resolveCostConfig(db, null, {
      countryCode: 'AU',
      regionCode: null,
      regionId: 'global',
      skipCache: true,
    });

    expect(result.config.pvCostPerKWp).toBe(1150);
    expect(
      result.attributions.find((a) => a.field === 'pvCostPerKWp'),
    ).toMatchObject({ layer: 'country', rowId: 'cb-au-na-pv' });
  });

  // Case 3 — unknown country + regionId='global' → layer 5 for all fields.
  it('falls through to layer 5 (global default) when country has no rows + regionId=global', async () => {
    const { db } = createMockDB([]);
    const result = await resolveCostConfig(db, null, {
      countryCode: 'ZZ',
      regionCode: null,
      regionId: 'global',
      skipCache: true,
    });

    for (const attr of result.attributions) {
      expect(attr.layer).toBe('global');
    }
    expect(result.overallConfidence).toBe('high');
  });

  // Case 4 — unknown country + regionId='sub-saharan-africa' → layer 4.
  it('uses layer 4 (regional preset) when regionId is a known non-global preset', async () => {
    const { db } = createMockDB([]);
    const result = await resolveCostConfig(db, null, {
      countryCode: null,
      regionCode: null,
      regionId: 'sub-saharan-africa',
      skipCache: true,
    });

    for (const attr of result.attributions) {
      expect(attr.layer).toBe('region');
      expect(attr.source).toContain('Sub-Saharan Africa');
    }
  });

  // Case 5 — bosMultiplier always layer 4 / 5 (never seeded per-country).
  it('always resolves bosMultiplier from the preset (layer 4/5), never country', async () => {
    const { db } = createMockDB([auNationalPv, auNationalLfp, auNationalGen]);
    const result = await resolveCostConfig(db, null, {
      countryCode: 'AU',
      regionCode: null,
      regionId: 'sub-saharan-africa',
      skipCache: true,
    });

    const bosAttr = result.attributions.find((a) => a.field === 'bosMultiplier');
    expect(bosAttr).toBeDefined();
    expect(bosAttr?.layer).toBe('region');
  });

  // Case 6 — KV cache hit: second call with the same args does NOT hit D1
  // for `cost_benchmarks`. EBATT-229a's layer-1 (vendor) still queries
  // `vendor_listings` per technology — those reads are not benchmark cache hits.
  it('short-circuits the cost_benchmarks D1 query on KV cache hit', async () => {
    const { db, prepare } = createMockDB([auNationalPv]);
    const cached = JSON.stringify([auNationalPv]);
    const { kv, get } = createMockKV({ 'cost-bench:v1:AU:_': cached });

    await resolveCostConfig(db, kv, {
      countryCode: 'AU',
      regionId: 'global',
    });

    expect(get).toHaveBeenCalledWith('cost-bench:v1:AU:_', 'json');
    const benchmarkSql = prepare.mock.calls.find(([sql]) =>
      /cost_benchmarks/.test(String(sql)),
    );
    expect(benchmarkSql).toBeUndefined();
  });

  // Case 7 — KV miss populates cache with 7-day TTL.
  it('writes to KV with expirationTtl=604800 on cache miss', async () => {
    const { db } = createMockDB([auNationalPv]);
    const { kv, put } = createMockKV();

    await resolveCostConfig(db, kv, {
      countryCode: 'AU',
      regionId: 'global',
    });

    expect(put).toHaveBeenCalledTimes(1);
    const [putKey, , putOpts] = put.mock.calls[0];
    expect(putKey).toBe('cost-bench:v1:AU:_');
    expect((putOpts as { expirationTtl?: number }).expirationTtl).toBe(604800);
  });

  // Case 8 — skipCache=true bypasses KV both on read and write.
  it('skipCache=true bypasses KV', async () => {
    const { db } = createMockDB([auNationalPv]);
    const { kv, get, put } = createMockKV();

    await resolveCostConfig(db, kv, {
      countryCode: 'AU',
      regionId: 'global',
      skipCache: true,
    });

    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  // Case 9 — vendor layer-1 stub returns null in Phase 1.
  it('lookupVendorPrice (layer 1 stub) returns null in Phase 1', async () => {
    const { db } = createMockDB([]);
    const row = await lookupVendorPrice(db, 'AU', 'NSW', 'solar_pv_kwp');
    expect(row).toBeNull();
  });

  // Case 10 — overallConfidence aggregates to the lowest seen.
  it('overallConfidence is the lowest confidence across all attributions', async () => {
    // auNationalGen has confidence='low', everything else falls through to high.
    const { db } = createMockDB([auNationalPv, auNationalLfp, auNationalGen]);
    const result = await resolveCostConfig(db, null, {
      countryCode: 'AU',
      regionId: 'global',
      skipCache: true,
    });

    expect(result.overallConfidence).toBe('low');
  });
});

describe('normaliseRegionCode', () => {
  it('normalises AU full names and abbreviations', () => {
    expect(normaliseRegionCode('AU', 'NSW')).toBe('NSW');
    expect(normaliseRegionCode('AU', 'nsw')).toBe('NSW');
    expect(normaliseRegionCode('AU', 'New South Wales')).toBe('NSW');
    expect(normaliseRegionCode('AU', 'Victoria')).toBe('VIC');
  });

  it('normalises NZ island names', () => {
    expect(normaliseRegionCode('NZ', 'NI')).toBe('NI');
    expect(normaliseRegionCode('NZ', 'North Island')).toBe('NI');
    expect(normaliseRegionCode('NZ', 'south island')).toBe('SI');
  });

  it('returns null for unknown countries or regions', () => {
    expect(normaliseRegionCode('AU', 'Atlantis')).toBeNull();
    expect(normaliseRegionCode('FJ', 'Viti Levu')).toBeNull();
    expect(normaliseRegionCode(null, 'NSW')).toBeNull();
    expect(normaliseRegionCode('AU', null)).toBeNull();
  });
});
