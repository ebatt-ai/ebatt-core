/**
 * Cost Data Service — EBATT-227 Sprint 2
 *
 * Layered cost-config resolver. For each numeric `CostModelConfig` field,
 * walks the cascade `vendor → country (region+national) → regional preset →
 * global default` and records a `CostAttribution` capturing which layer hit.
 *
 * Layer 1 (vendor) is a Phase-1 stub returning `null` — wired so EBATT-229
 * can plug in without an API change. Layers 2 and 3 read `cost_benchmarks`
 * via `listBenchmarks` (region-specific rows precede national rows by query
 * ordering, so first-match wins). Layer 4 wraps `getRegionalConfig`. Layer 5
 * is `DEFAULT_COST_CONFIG`.
 *
 * KV cache (7-day TTL) keys benchmark lookups by country + region. Cache key
 * format: `cost-bench:v1:<country|_>:<region|_>`.
 *
 * Spec: docs/agent-comms/EBATT-227/SPEC.md §4.3, §2.1
 */
import type { D1Database, KVNamespace } from '@/lib/cloudflare-types';
import { getCached } from '@/lib/ai/cache';
import { listActiveListings } from '@/lib/vendor-listings/listings-queries';
import type { VendorListingCategory } from '@/lib/vendor-listings/types';
import { REGIONAL_PRESETS, getRegionalConfig } from './defaults';
import { listBenchmarks } from './queries';
import type { CostModelConfig } from './types';
import type {
  CostAttribution,
  CostBenchmarkRow,
  CostConfidence,
  CostTechnology,
  ResolveCostConfigArgs,
  ResolvedCostConfig,
} from './cost-data-types';

const KV_TTL_SECONDS = 604800; // 7 days

const PRESET_EFFECTIVE_DATE = '2023-01-01';
const GLOBAL_DEFAULT_SOURCE = 'Global default';

const CONFIDENCE_RANK: Record<CostConfidence, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Mapping from `cost_benchmarks.technology` values to the `CostModelConfig`
 * numeric fields they resolve. Technologies absent from this map (e.g.
 * `bos_multiplier`, `inverter_kw`, `diesel_fuel_litre`, `battery_vrla_kwh`)
 * are intentionally not mapped to any field in Phase 1 — they remain in the
 * benchmarks table for forward-compatibility but always fall through to
 * layer 4/5. See SPEC §11 Known Unknown #2.
 */
const TECH_TO_FIELD: Partial<Record<CostTechnology, keyof CostModelConfig>> = {
  solar_pv_kwp: 'pvCostPerKWp',
  battery_lfp_kwh: 'battCostPerKWh',
  generator_diesel_kw: 'genCostPerKW',
};

/** Numeric fields on `CostModelConfig` that always carry an attribution. */
const ATTRIBUTED_FIELDS: ReadonlyArray<keyof CostModelConfig> = [
  'pvCostPerKWp',
  'battCostPerKWh',
  'genCostPerKW',
  'bosMultiplier',
  'discountRate',
  'projectLifetimeYears',
  'batteryLifetimeYears',
  'pvOMPercent',
  'battOMPercent',
  'genOMPerHour',
  'genOMPercent',
];

/** Map a CostTechnology to the VendorListingCategory it competes for. */
export function technologyToCategory(
  tech: CostTechnology,
): VendorListingCategory | null {
  switch (tech) {
    case 'solar_pv_kwp':
      return 'solar_pv';
    case 'battery_lfp_kwh':
    case 'battery_vrla_kwh':
      return 'battery';
    case 'inverter_kw':
      return 'inverter';
    case 'generator_diesel_kw':
      return 'generator';
    default:
      return null;
  }
}

function priceUnitFor(category: VendorListingCategory, currency: string): string {
  switch (category) {
    case 'solar_pv':
      return `${currency}/kWp`;
    case 'battery':
      return `${currency}/kWh`;
    case 'inverter':
    case 'generator':
      return `${currency}/kW`;
  }
}

function unixToIsoDate(unix: number | null): string | null {
  if (unix == null) return null;
  return new Date(unix * 1000).toISOString().slice(0, 10);
}

/**
 * Layer 1 vendor lookup (EBATT-229a Sprint 1). Reads `vendor_listings`
 * for the resolved (country, region, category) and returns the cheapest
 * priced active row adapted to a `CostBenchmarkRow`. Returns null when no
 * vendor row exists or the technology has no vendor catalogue mapping
 * (`bos_multiplier`, `diesel_fuel_litre`).
 */
export async function lookupVendorPrice(
  db: D1Database,
  countryCode: string,
  regionCode: string | null | undefined,
  technology: CostTechnology,
): Promise<CostBenchmarkRow | null> {
  const category = technologyToCategory(technology);
  if (!category) return null;
  const listings = await listActiveListings(db, {
    countryCode,
    regionCode: regionCode ?? null,
    category,
    limit: 50,
  });
  let cheapest = null as (typeof listings)[number] | null;
  for (const row of listings) {
    if (row.price_amount == null || row.price_amount <= 0) continue;
    if (!cheapest || row.price_amount < (cheapest.price_amount ?? Infinity)) {
      cheapest = row;
    }
  }
  if (!cheapest || cheapest.price_amount == null) return null;
  const source = `vendor:${cheapest.manufacturer_id}:${cheapest.id}`;
  return {
    id: source,
    country_code: cheapest.country_code ?? countryCode,
    region_code: cheapest.region_code ?? regionCode ?? null,
    technology,
    cost_per_unit: cheapest.price_amount,
    unit: priceUnitFor(category, cheapest.price_currency),
    currency: cheapest.price_currency,
    source,
    effective_date: unixToIsoDate(cheapest.updated_at) ?? PRESET_EFFECTIVE_DATE,
    expires_at: unixToIsoDate(cheapest.expires_at),
    confidence: 'high',
  };
}

function pickRowForTechnology(
  rows: CostBenchmarkRow[],
  technology: CostTechnology,
): CostBenchmarkRow | null {
  for (const row of rows) {
    if (row.technology === technology) return row;
  }
  return null;
}

function lowerConfidence(a: CostConfidence, b: CostConfidence): CostConfidence {
  return CONFIDENCE_RANK[a] >= CONFIDENCE_RANK[b] ? a : b;
}

function regionPresetSource(regionId: string): string {
  const preset = REGIONAL_PRESETS.find((p) => p.id === regionId);
  return preset ? `Regional preset: ${preset.name}` : GLOBAL_DEFAULT_SOURCE;
}

interface LayerInfo {
  layer: 'region' | 'global';
  source: string;
}

/** Decide whether the regional preset is layer-4 (region) or layer-5 (global). */
function classifyPresetLayer(regionId: string | null | undefined): LayerInfo {
  if (!regionId || regionId === 'global') {
    return { layer: 'global', source: GLOBAL_DEFAULT_SOURCE };
  }
  const preset = REGIONAL_PRESETS.find((p) => p.id === regionId);
  if (!preset || preset.id === 'global') {
    return { layer: 'global', source: GLOBAL_DEFAULT_SOURCE };
  }
  return { layer: 'region', source: regionPresetSource(regionId) };
}

/**
 * Resolve a `CostModelConfig` via the layered cascade.
 *
 * - When `countryCode` is null/undefined the resolver skips layers 1-3 and
 *   falls through to the regional preset (or global default).
 * - When `skipCache` is true the KV cache is bypassed on read and write.
 * - When `kv` is null the cache layer degrades gracefully (see `getCached`).
 */
export async function resolveCostConfig(
  db: D1Database,
  kv: KVNamespace | null,
  args: ResolveCostConfigArgs,
): Promise<ResolvedCostConfig> {
  const { countryCode, regionCode, regionId, skipCache = false } = args;
  const presetLayer = classifyPresetLayer(regionId);
  const baseConfig = getRegionalConfig(regionId ?? 'global');
  const config: CostModelConfig = { ...baseConfig };
  const attributions: CostAttribution[] = [];

  // Layers 2 + 3 — country + national rows. Skipped when countryCode missing.
  let benchmarkRows: CostBenchmarkRow[] = [];
  if (countryCode) {
    const fetcher = (): Promise<CostBenchmarkRow[]> =>
      listBenchmarks(db, { countryCode, regionCode: regionCode ?? null });
    if (skipCache) {
      benchmarkRows = await fetcher();
    } else {
      const key = `cost-bench:v1:${countryCode}:${regionCode ?? '_'}`;
      benchmarkRows = await getCached(kv, key, KV_TTL_SECONDS, fetcher);
    }
  }

  // Resolve country-mapped fields (layers 1-3) one by one. Falls through to
  // the preset config (already in `config` from the spread above) when no
  // country row matches.
  const countryAttributedFields = new Set<keyof CostModelConfig>();
  for (const [tech, field] of Object.entries(TECH_TO_FIELD) as Array<
    [CostTechnology, keyof CostModelConfig]
  >) {
    let row: CostBenchmarkRow | null = null;
    let isVendor = false;

    if (countryCode) {
      row = await lookupVendorPrice(db, countryCode, regionCode, tech);
      if (row) isVendor = true;
    }

    if (!row && countryCode) {
      // Layers 2 + 3: country (region or national) — first match wins thanks
      // to the region-first ordering enforced by `listBenchmarks`.
      row = pickRowForTechnology(benchmarkRows, tech);
    }

    countryAttributedFields.add(field);
    if (row) {
      (config as unknown as Record<string, number>)[field] = row.cost_per_unit;
      attributions.push({
        field,
        source: row.source,
        effectiveDate: row.effective_date,
        confidence: row.confidence,
        layer: isVendor ? 'vendor' : 'country',
        rowId: row.id,
      });
    } else {
      attributions.push({
        field,
        source: presetLayer.source,
        effectiveDate: PRESET_EFFECTIVE_DATE,
        confidence: 'high',
        layer: presetLayer.layer,
      });
    }
  }

  // Remaining fields always resolve from the preset config (layer 4 or 5).
  for (const field of ATTRIBUTED_FIELDS) {
    if (countryAttributedFields.has(field)) continue;
    attributions.push({
      field,
      source: presetLayer.source,
      effectiveDate: PRESET_EFFECTIVE_DATE,
      confidence: 'high',
      layer: presetLayer.layer,
    });
  }

  const overallConfidence = attributions.reduce<CostConfidence>(
    (acc, a) => lowerConfidence(acc, a.confidence),
    'high',
  );

  return { config, attributions, overallConfidence };
}

// ── Region normaliser ──────────────────────────────────────────────────
// Inlined here per SPEC §11 Known Unknown #3 — small enough to live with
// the resolver. Covers AU 7 states + NZ 2 islands; case-insensitive with
// full-name aliases. Unknown inputs return null so the resolver falls
// through to the national row (layer 3).

const AU_REGION_ALIASES: Record<string, string> = {
  nsw: 'NSW',
  'new south wales': 'NSW',
  vic: 'VIC',
  victoria: 'VIC',
  qld: 'QLD',
  queensland: 'QLD',
  wa: 'WA',
  'western australia': 'WA',
  sa: 'SA',
  'south australia': 'SA',
  tas: 'TAS',
  tasmania: 'TAS',
  nt: 'NT',
  'northern territory': 'NT',
};

const NZ_REGION_ALIASES: Record<string, string> = {
  ni: 'NI',
  'north island': 'NI',
  si: 'SI',
  'south island': 'SI',
};

export function normaliseRegionCode(
  country: string | null | undefined,
  region: string | null | undefined,
): string | null {
  if (!country || !region) return null;
  const key = region.trim().toLowerCase();
  if (!key) return null;
  switch (country.toUpperCase()) {
    case 'AU':
      return AU_REGION_ALIASES[key] ?? null;
    case 'NZ':
      return NZ_REGION_ALIASES[key] ?? null;
    default:
      return null;
  }
}
