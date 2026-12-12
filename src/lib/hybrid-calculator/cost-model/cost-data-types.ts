/**
 * Cost Data Types — EBATT-227 Sprint 1
 *
 * Types for the country-level cost benchmark table (`cost_benchmarks`)
 * and the layered `resolveCostConfig` service signature. Phase 1 ships
 * the table + types + queries; Phase 2 (Sprint 2) introduces the
 * service implementation that consumes these types.
 *
 * Spec: docs/agent-comms/EBATT-227/SPEC.md §4.1
 */

import type { CostModelConfig } from './types';

/** Technology enum mirroring the cost_benchmarks.technology CHECK list. */
export type CostTechnology =
  | 'solar_pv_kwp'
  | 'battery_lfp_kwh'
  | 'battery_vrla_kwh'
  | 'inverter_kw'
  | 'generator_diesel_kw'
  | 'bos_multiplier'
  | 'diesel_fuel_litre';

export type CostConfidence = 'high' | 'medium' | 'low';

export type CostLayer = 'vendor' | 'country' | 'region' | 'global';

/** One row from the `cost_benchmarks` table. */
export interface CostBenchmarkRow {
  id: string;
  /** ISO 3166-1 alpha-2 country code. */
  country_code: string;
  /** Sub-national code (e.g. 'NSW', 'NI') or null for national rows. */
  region_code: string | null;
  technology: CostTechnology;
  cost_per_unit: number;
  /** Display string, e.g. 'AUD/kWp', 'NZD/kWh', 'USD/L'. */
  unit: string;
  /** ISO 4217 currency code. */
  currency: string;
  /** 'IRENA_2023' | 'CSIRO_GENCOST_2025' | 'MBIE_2025' | 'AIP_2026Q1' | 'vendor:<uuid>'. */
  source: string;
  /** ISO date when the source data is valid-from. */
  effective_date: string;
  /** ISO date when the row should be skipped, or null. */
  expires_at: string | null;
  confidence: CostConfidence;
}

/**
 * Per-field provenance recorded by the resolver. Each numeric field on
 * the resolved CostModelConfig carries one of these so the UI can render
 * source-attribution pills (FR-cost-7, FR-cost-8).
 */
export interface CostAttribution {
  field: keyof CostModelConfig;
  source: string;
  effectiveDate: string;
  confidence: CostConfidence;
  layer: CostLayer;
  /**
   * Resolved row id for layer === 'country' or 'vendor', enabling deep
   * links to the benchmarks browser (Phase 5 admin UI).
   */
  rowId?: string;
}

/** Resolver output: the merged config plus per-field provenance. */
export interface ResolvedCostConfig {
  config: CostModelConfig;
  attributions: CostAttribution[];
  /**
   * Lowest confidence across all fields. Used by the UI to colour the
   * headline LCOE pill.
   */
  overallConfidence: CostConfidence;
}

/** Arguments accepted by `resolveCostConfig` (Sprint 2 implementation). */
export interface ResolveCostConfigArgs {
  /** ISO 3166-1 alpha-2; null skips layers 1-3. */
  countryCode?: string | null;
  /** Sub-national code; null/undefined falls through to layer 3. */
  regionCode?: string | null;
  /** Legacy regionId for layer 4 ('global', 'sub-saharan-africa', 'southeast-asia'). */
  regionId?: string | null;
  /** When true, bypass the KV cache on read and write. */
  skipCache?: boolean;
}
