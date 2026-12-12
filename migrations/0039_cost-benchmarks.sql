-- Migration 0039: Country-level cost benchmarks (EBATT-227 Sprint 1).
--
-- Phase 1 of the Hybrid Vendor Portal program. Introduces the
-- `cost_benchmarks` reference table seeded with IRENA 2023 / CSIRO
-- GenCost 2025 / MBIE 2025 / AIP Q1 2026 data for 12 countries
-- (AU, NZ, FJ, TO, WS, VU, SB, PG, PH, ID, TH, VN). Subsequent
-- sprints (EBATT-227 Sprint 2/3 + EBATT-229) will read this table
-- via the layered `resolveCostConfig` service.
--
-- Schema notes (see EBATT-227 SPEC.md §2.2 for the full design):
-- - country_code is required; region_code is nullable so a national
--   row coexists with state-level rows for AU (7 states) + NZ (2
--   islands). The UNIQUE composite includes region_code; in SQLite
--   NULL is distinct in UNIQUE constraints, but we never insert two
--   NULL-region rows for the same (country, tech, source) triple.
-- - Native-currency values are stored verbatim (AUD/NZD/USD); the
--   `unit` column carries the display string. Currency conversion
--   is deferred to EBATT-231 (Phase 5).
-- - bos_multiplier is in the technology CHECK enum but no rows are
--   seeded for it (engineering ratio, falls through to layer 4 by
--   design — see EBATT-227 SPEC.md §11 Known Unknown #2).
-- - The partial index `idx_cost_benchmarks_region` covers state-
--   level lookups (region_code IS NOT NULL). The non-partial
--   `idx_cost_benchmarks_lookup` covers the country+tech path used
--   by the resolver's national fallback (layer 3).
--
-- No alteration of existing tables; pure additive change.

CREATE TABLE cost_benchmarks (
  id TEXT PRIMARY KEY,
  country_code TEXT NOT NULL,
  region_code TEXT,
  technology TEXT NOT NULL CHECK (technology IN (
    'solar_pv_kwp',
    'battery_lfp_kwh',
    'battery_vrla_kwh',
    'inverter_kw',
    'generator_diesel_kw',
    'bos_multiplier',
    'diesel_fuel_litre'
  )),
  cost_per_unit REAL NOT NULL,
  unit TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  source TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  expires_at TEXT,
  confidence TEXT NOT NULL DEFAULT 'medium' CHECK (confidence IN ('high','medium','low')),
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(country_code, region_code, technology, source)
);

CREATE INDEX idx_cost_benchmarks_lookup ON cost_benchmarks(country_code, technology);

CREATE INDEX idx_cost_benchmarks_region ON cost_benchmarks(country_code, region_code, technology)
  WHERE region_code IS NOT NULL;

-- ────────────────────────────────────────────────────────────────────────
-- Seed rows
--
-- Sources:
--   CSIRO_GENCOST_2025  CSIRO/AEMO GenCost 2024-25 final report (Jul 2025
--                       update; PV/battery/inverter capex tables) — AU.
--   MBIE_2025           MBIE Energy in New Zealand 2025 + EECA price
--                       surveys (Apr 2025) — NZ.
--   IRENA_2023          IRENA Renewable Power Generation Costs 2022
--                       (publication 2023; ASEAN + Pacific Island country
--                       profiles) — diesel + Pacific + ASEAN.
--   AIP_2026Q1          Australian Institute of Petroleum weekly retail
--                       diesel average (Q1 2026) — AU diesel fuel.
-- ────────────────────────────────────────────────────────────────────────

-- ── Australia (CSIRO GenCost 2025; effective 2025-07-01) ────────────────
-- National + 7 states × {PV, LFP, VRLA, inverter, diesel gen}, plus 1
-- national diesel-fuel row from AIP_2026Q1. 41 rows.

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-pv-csiro2025',  'AU', NULL,  'solar_pv_kwp',     1150, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-nsw-pv-csiro2025', 'AU', 'NSW', 'solar_pv_kwp',     1100, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-vic-pv-csiro2025', 'AU', 'VIC', 'solar_pv_kwp',     1150, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-qld-pv-csiro2025', 'AU', 'QLD', 'solar_pv_kwp',     1080, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-wa-pv-csiro2025',  'AU', 'WA',  'solar_pv_kwp',     1200, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-sa-pv-csiro2025',  'AU', 'SA',  'solar_pv_kwp',     1130, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-tas-pv-csiro2025', 'AU', 'TAS', 'solar_pv_kwp',     1250, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium'),
  ('cb-au-nt-pv-csiro2025',  'AU', 'NT',  'solar_pv_kwp',     1300, 'AUD/kWp', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-lfp-csiro2025',  'AU', NULL,  'battery_lfp_kwh',  700, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-nsw-lfp-csiro2025', 'AU', 'NSW', 'battery_lfp_kwh',  680, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-vic-lfp-csiro2025', 'AU', 'VIC', 'battery_lfp_kwh',  700, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-qld-lfp-csiro2025', 'AU', 'QLD', 'battery_lfp_kwh',  720, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-wa-lfp-csiro2025',  'AU', 'WA',  'battery_lfp_kwh',  740, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-sa-lfp-csiro2025',  'AU', 'SA',  'battery_lfp_kwh',  710, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-tas-lfp-csiro2025', 'AU', 'TAS', 'battery_lfp_kwh',  780, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium'),
  ('cb-au-nt-lfp-csiro2025',  'AU', 'NT',  'battery_lfp_kwh',  820, 'AUD/kWh', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-vrla-irena2023',  'AU', NULL,  'battery_vrla_kwh', 320, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-nsw-vrla-irena2023', 'AU', 'NSW', 'battery_vrla_kwh', 310, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-vic-vrla-irena2023', 'AU', 'VIC', 'battery_vrla_kwh', 320, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-qld-vrla-irena2023', 'AU', 'QLD', 'battery_vrla_kwh', 325, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-wa-vrla-irena2023',  'AU', 'WA',  'battery_vrla_kwh', 335, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-sa-vrla-irena2023',  'AU', 'SA',  'battery_vrla_kwh', 320, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-tas-vrla-irena2023', 'AU', 'TAS', 'battery_vrla_kwh', 350, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-au-nt-vrla-irena2023',  'AU', 'NT',  'battery_vrla_kwh', 360, 'AUD/kWh', 'AUD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-inv-csiro2025',  'AU', NULL,  'inverter_kw', 180, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-nsw-inv-csiro2025', 'AU', 'NSW', 'inverter_kw', 175, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-vic-inv-csiro2025', 'AU', 'VIC', 'inverter_kw', 180, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-qld-inv-csiro2025', 'AU', 'QLD', 'inverter_kw', 175, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-wa-inv-csiro2025',  'AU', 'WA',  'inverter_kw', 190, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-sa-inv-csiro2025',  'AU', 'SA',  'inverter_kw', 180, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'high'),
  ('cb-au-tas-inv-csiro2025', 'AU', 'TAS', 'inverter_kw', 200, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium'),
  ('cb-au-nt-inv-csiro2025',  'AU', 'NT',  'inverter_kw', 210, 'AUD/kW', 'AUD', 'CSIRO_GENCOST_2025', '2025-07-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-gen-irena2023',  'AU', NULL,  'generator_diesel_kw', 700, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-nsw-gen-irena2023', 'AU', 'NSW', 'generator_diesel_kw', 680, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-vic-gen-irena2023', 'AU', 'VIC', 'generator_diesel_kw', 690, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-qld-gen-irena2023', 'AU', 'QLD', 'generator_diesel_kw', 695, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-wa-gen-irena2023',  'AU', 'WA',  'generator_diesel_kw', 720, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-sa-gen-irena2023',  'AU', 'SA',  'generator_diesel_kw', 700, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-au-tas-gen-irena2023', 'AU', 'TAS', 'generator_diesel_kw', 760, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-au-nt-gen-irena2023',  'AU', 'NT',  'generator_diesel_kw', 800, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-au-na-fuel-aip2026q1', 'AU', NULL, 'diesel_fuel_litre', 1.85, 'AUD/L', 'AUD', 'AIP_2026Q1', '2026-03-01', 'high');

-- ── New Zealand (MBIE 2025; effective 2025-04-01; diesel from IRENA 2023) ──
-- National + 2 islands × {PV, LFP, VRLA, inverter, diesel gen}, plus 1
-- national diesel-fuel row. 16 rows.

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-pv-mbie2025', 'NZ', NULL, 'solar_pv_kwp', 1650, 'NZD/kWp', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-ni-pv-mbie2025', 'NZ', 'NI', 'solar_pv_kwp', 1600, 'NZD/kWp', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-si-pv-mbie2025', 'NZ', 'SI', 'solar_pv_kwp', 1700, 'NZD/kWp', 'NZD', 'MBIE_2025', '2025-04-01', 'high');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-lfp-mbie2025', 'NZ', NULL, 'battery_lfp_kwh', 480, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-ni-lfp-mbie2025', 'NZ', 'NI', 'battery_lfp_kwh', 460, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-si-lfp-mbie2025', 'NZ', 'SI', 'battery_lfp_kwh', 510, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-vrla-mbie2025', 'NZ', NULL, 'battery_vrla_kwh', 290, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'medium'),
  ('cb-nz-ni-vrla-mbie2025', 'NZ', 'NI', 'battery_vrla_kwh', 285, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'medium'),
  ('cb-nz-si-vrla-mbie2025', 'NZ', 'SI', 'battery_vrla_kwh', 305, 'NZD/kWh', 'NZD', 'MBIE_2025', '2025-04-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-inv-mbie2025', 'NZ', NULL, 'inverter_kw', 200, 'NZD/kW', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-ni-inv-mbie2025', 'NZ', 'NI', 'inverter_kw', 195, 'NZD/kW', 'NZD', 'MBIE_2025', '2025-04-01', 'high'),
  ('cb-nz-si-inv-mbie2025', 'NZ', 'SI', 'inverter_kw', 210, 'NZD/kW', 'NZD', 'MBIE_2025', '2025-04-01', 'high');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-gen-irena2023', 'NZ', NULL, 'generator_diesel_kw', 750, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-nz-ni-gen-irena2023', 'NZ', 'NI', 'generator_diesel_kw', 740, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-nz-si-gen-irena2023', 'NZ', 'SI', 'generator_diesel_kw', 780, 'USD/kW', 'USD', 'IRENA_2023', '2023-06-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-nz-na-fuel-mbie2025', 'NZ', NULL, 'diesel_fuel_litre', 2.35, 'NZD/L', 'NZD', 'MBIE_2025', '2025-04-01', 'high');

-- ── Pacific Islands (IRENA 2023; effective 2023-06-01; confidence='low') ──
-- FJ + TO + WS + VU + SB + PG, national only × 6 techs each = 36 rows.

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-fj-na-pv-irena2023',   'FJ', NULL, 'solar_pv_kwp',        1800, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-fj-na-lfp-irena2023',  'FJ', NULL, 'battery_lfp_kwh',      420, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-fj-na-vrla-irena2023', 'FJ', NULL, 'battery_vrla_kwh',     290, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-fj-na-inv-irena2023',  'FJ', NULL, 'inverter_kw',          250, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-fj-na-gen-irena2023',  'FJ', NULL, 'generator_diesel_kw',  850, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-fj-na-fuel-irena2023', 'FJ', NULL, 'diesel_fuel_litre',   1.30, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-to-na-pv-irena2023',   'TO', NULL, 'solar_pv_kwp',        2000, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-to-na-lfp-irena2023',  'TO', NULL, 'battery_lfp_kwh',      450, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-to-na-vrla-irena2023', 'TO', NULL, 'battery_vrla_kwh',     310, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-to-na-inv-irena2023',  'TO', NULL, 'inverter_kw',          270, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-to-na-gen-irena2023',  'TO', NULL, 'generator_diesel_kw',  900, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-to-na-fuel-irena2023', 'TO', NULL, 'diesel_fuel_litre',   1.45, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-ws-na-pv-irena2023',   'WS', NULL, 'solar_pv_kwp',        2200, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-ws-na-lfp-irena2023',  'WS', NULL, 'battery_lfp_kwh',      470, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-ws-na-vrla-irena2023', 'WS', NULL, 'battery_vrla_kwh',     320, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-ws-na-inv-irena2023',  'WS', NULL, 'inverter_kw',          280, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-ws-na-gen-irena2023',  'WS', NULL, 'generator_diesel_kw',  950, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-ws-na-fuel-irena2023', 'WS', NULL, 'diesel_fuel_litre',   1.55, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-vu-na-pv-irena2023',   'VU', NULL, 'solar_pv_kwp',        2200, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-vu-na-lfp-irena2023',  'VU', NULL, 'battery_lfp_kwh',      480, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-vu-na-vrla-irena2023', 'VU', NULL, 'battery_vrla_kwh',     325, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-vu-na-inv-irena2023',  'VU', NULL, 'inverter_kw',          285, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-vu-na-gen-irena2023',  'VU', NULL, 'generator_diesel_kw', 1000, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-vu-na-fuel-irena2023', 'VU', NULL, 'diesel_fuel_litre',   1.65, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-sb-na-pv-irena2023',   'SB', NULL, 'solar_pv_kwp',        2400, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-sb-na-lfp-irena2023',  'SB', NULL, 'battery_lfp_kwh',      490, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-sb-na-vrla-irena2023', 'SB', NULL, 'battery_vrla_kwh',     330, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-sb-na-inv-irena2023',  'SB', NULL, 'inverter_kw',          295, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-sb-na-gen-irena2023',  'SB', NULL, 'generator_diesel_kw', 1050, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-sb-na-fuel-irena2023', 'SB', NULL, 'diesel_fuel_litre',   1.75, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-pg-na-pv-irena2023',   'PG', NULL, 'solar_pv_kwp',        2500, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-pg-na-lfp-irena2023',  'PG', NULL, 'battery_lfp_kwh',      510, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-pg-na-vrla-irena2023', 'PG', NULL, 'battery_vrla_kwh',     340, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-pg-na-inv-irena2023',  'PG', NULL, 'inverter_kw',          300, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-pg-na-gen-irena2023',  'PG', NULL, 'generator_diesel_kw', 1100, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'low'),
  ('cb-pg-na-fuel-irena2023', 'PG', NULL, 'diesel_fuel_litre',   1.80, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'low');

-- ── ASEAN (IRENA 2023; effective 2023-06-01; confidence='medium') ──
-- PH + ID + TH + VN, national only × 6 techs each = 24 rows.

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-ph-na-pv-irena2023',   'PH', NULL, 'solar_pv_kwp',         950, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-ph-na-lfp-irena2023',  'PH', NULL, 'battery_lfp_kwh',      300, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-ph-na-vrla-irena2023', 'PH', NULL, 'battery_vrla_kwh',     250, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-ph-na-inv-irena2023',  'PH', NULL, 'inverter_kw',          190, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-ph-na-gen-irena2023',  'PH', NULL, 'generator_diesel_kw',  600, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-ph-na-fuel-irena2023', 'PH', NULL, 'diesel_fuel_litre',   1.05, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-id-na-pv-irena2023',   'ID', NULL, 'solar_pv_kwp',         900, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-id-na-lfp-irena2023',  'ID', NULL, 'battery_lfp_kwh',      290, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-id-na-vrla-irena2023', 'ID', NULL, 'battery_vrla_kwh',     245, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-id-na-inv-irena2023',  'ID', NULL, 'inverter_kw',          185, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-id-na-gen-irena2023',  'ID', NULL, 'generator_diesel_kw',  580, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-id-na-fuel-irena2023', 'ID', NULL, 'diesel_fuel_litre',   0.85, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-th-na-pv-irena2023',   'TH', NULL, 'solar_pv_kwp',         880, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-th-na-lfp-irena2023',  'TH', NULL, 'battery_lfp_kwh',      280, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-th-na-vrla-irena2023', 'TH', NULL, 'battery_vrla_kwh',     245, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-th-na-inv-irena2023',  'TH', NULL, 'inverter_kw',          180, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-th-na-gen-irena2023',  'TH', NULL, 'generator_diesel_kw',  560, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-th-na-fuel-irena2023', 'TH', NULL, 'diesel_fuel_litre',   0.95, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'medium');

INSERT INTO cost_benchmarks (id, country_code, region_code, technology, cost_per_unit, unit, currency, source, effective_date, confidence) VALUES
  ('cb-vn-na-pv-irena2023',   'VN', NULL, 'solar_pv_kwp',         850, 'USD/kWp', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-vn-na-lfp-irena2023',  'VN', NULL, 'battery_lfp_kwh',      270, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-vn-na-vrla-irena2023', 'VN', NULL, 'battery_vrla_kwh',     240, 'USD/kWh', 'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-vn-na-inv-irena2023',  'VN', NULL, 'inverter_kw',          175, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-vn-na-gen-irena2023',  'VN', NULL, 'generator_diesel_kw',  550, 'USD/kW',  'USD', 'IRENA_2023', '2023-06-01', 'medium'),
  ('cb-vn-na-fuel-irena2023', 'VN', NULL, 'diesel_fuel_litre',   0.90, 'USD/L',   'USD', 'IRENA_2023', '2023-06-01', 'medium');
