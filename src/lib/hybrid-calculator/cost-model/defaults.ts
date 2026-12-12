/**
 * Default Cost Parameters — EBATT-107 (refreshed by EBATT-233)
 *
 * Fallback regional cost presets used by the country-aware resolver in
 * `cost-data-service.ts` when no `cost_benchmarks` D1 row matches the
 * project's country. Country-matched paths (AU/NZ via cost_benchmarks,
 * seeded by EBATT-227) take precedence and are unaffected by this file.
 *
 * Sources (all 2024–2025 primary publications, retrieved 2026-05-11):
 * - IRENA (2025) Renewable Power Generation Costs in 2024 — global &
 *   regional total installed cost (TIC) for utility-scale PV; BESS TIC.
 *   https://www.irena.org/Publications/2025/Jul/Renewable-Power-Generation-Costs-in-2024
 * - BloombergNEF (2025) BESS Price Survey / Lithium-Ion Battery Pack
 *   Prices — turnkey BESS and LFP stationary pack pricing (Dec 2025).
 *   https://about.bnef.com/insights/clean-transport/lithium-ion-battery-pack-prices-fall-to-108-per-kilowatt-hour-despite-rising-metal-prices-bloombergnef/
 * - NREL Annual Technology Baseline 2025 — reciprocating engine
 *   (diesel genset) capex and O&M.
 *   https://atb.nrel.gov/electricity/2025
 * - IEA (2024) Southeast Asia Energy Outlook 2024 — ASEAN regional
 *   PV installed cost.
 *   https://www.iea.org/reports/southeast-asia-energy-outlook-2024
 * - HOMER Pro documentation (2025) — diesel genset O&M defaults.
 *   https://www.homerenergy.com/products/pro/docs/
 */

import type { CostModelConfig, RegionalCostPreset } from './types';

// ── Default (Global Average) ────────────────────────────────────────────

export const DEFAULT_COST_CONFIG: CostModelConfig = {
  pvCostPerKWp: 700,           // $/kWp — IRENA 2025 global weighted-avg utility-scale PV TIC ($691/kW, 2024)
  battCostPerKWh: 165,         // $/kWh — BNEF 2025 turnkey BESS ($117/kWh) less project BoS (allowed for by bosMultiplier)
  genCostPerKW: 600,           // $/kW — NREL ATB 2025 reciprocating engine installed cost (diesel genset)
  bosMultiplier: 0.18,         // 18% of equipment cost — IRENA 2025 soft-cost share has trended down vs. 2023
  discountRate: 0.08,          // 8% nominal — typical for emerging-market project finance (IRENA 2025 WACC range)
  projectLifetimeYears: 20,    // years — standard PV project lifetime (IRENA convention)
  batteryLifetimeYears: 10,    // years — LFP cycle life at 1 cycle/day (BNEF 2025 stationary pack)
  pvOMPercent: 0.013,          // 1.3% of PV capex/year — IRENA 2025 (slightly lower vs. 2023 as soft costs decline)
  battOMPercent: 0.015,        // 1.5% of battery capex/year — BNEF 2025 stationary-storage estimate
  genOMPerHour: 5.50,          // $/hour runtime — HOMER Pro 2025 / NREL ATB 2025 diesel genset O&M (50–500 kW range)
  genOMPercent: 0.03,          // 3% of generator capex/year — HOMER Pro 2025 default
};

// ── Regional Presets ────────────────────────────────────────────────────

const SUB_SAHARAN_AFRICA_CONFIG: CostModelConfig = {
  pvCostPerKWp: 1100,          // $/kWp — IRENA 2025 Africa regional TIC ($1,093/kW, 2024) — logistics + financing premium
  battCostPerKWh: 200,         // $/kWh — BNEF 2025 LFP stationary base + SSA import premium (~20%)
  genCostPerKW: 500,           // $/kW — NREL ATB 2025; diesel widely available locally, lower installed cost
  bosMultiplier: 0.25,         // 25% — higher installation complexity, remote sites (IRENA 2025 Africa BoS share)
  discountRate: 0.10,          // 10% — IRENA 2025 SSA WACC range (higher country risk premium)
  projectLifetimeYears: 20,
  batteryLifetimeYears: 8,     // shorter due to high ambient temperature stress (BNEF 2025 derating guidance)
  pvOMPercent: 0.02,           // 2% — dust/cleaning in arid climates (IRENA 2025 Africa Outlook)
  battOMPercent: 0.02,         // 2% — active temperature management required
  genOMPerHour: 6.50,          // $/hour — higher parts/labor cost in remote locations (HOMER Pro 2025 emerging-market preset)
  genOMPercent: 0.04,          // 4% — parts availability premium
};

const SOUTHEAST_ASIA_CONFIG: CostModelConfig = {
  pvCostPerKWp: 850,           // $/kWp — IEA 2024 Southeast Asia Energy Outlook ASEAN regional avg (~$0.65–0.80/W AC → ~810–1,000 USD/kWp DC)
  battCostPerKWh: 130,         // $/kWh — BNEF 2025 LFP pack price (China $84/kWh) + modest integration markup for ASEAN
  genCostPerKW: 550,           // $/kW — NREL ATB 2025; moderate installed cost
  bosMultiplier: 0.18,         // 18% — established solar installation industry (IEA 2024 SEA Outlook)
  discountRate: 0.08,          // 8% — IEA 2024 ASEAN WACC, moderate risk premium
  projectLifetimeYears: 20,
  batteryLifetimeYears: 9,     // moderate temperature stress vs. SSA (BNEF 2025 tropical-climate guidance)
  pvOMPercent: 0.013,          // 1.3% — IRENA 2025 (matches global trend)
  battOMPercent: 0.015,        // 1.5% — BNEF 2025 stationary storage
  genOMPerHour: 4.50,          // $/hour — lower labor cost (HOMER Pro 2025 SEA preset)
  genOMPercent: 0.03,          // 3% — standard
};

export const REGIONAL_PRESETS: readonly RegionalCostPreset[] = [
  {
    name: 'Global Average',
    id: 'global',
    config: DEFAULT_COST_CONFIG,
  },
  {
    name: 'Sub-Saharan Africa',
    id: 'sub-saharan-africa',
    config: SUB_SAHARAN_AFRICA_CONFIG,
  },
  {
    name: 'Southeast Asia',
    id: 'southeast-asia',
    config: SOUTHEAST_ASIA_CONFIG,
  },
] as const;

/**
 * Look up a regional cost preset by ID.
 * Returns DEFAULT_COST_CONFIG if the region is not found.
 */
export function getRegionalConfig(regionId: string): CostModelConfig {
  const preset = REGIONAL_PRESETS.find((p) => p.id === regionId);
  return preset?.config ?? DEFAULT_COST_CONFIG;
}
