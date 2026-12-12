/**
 * Cost Model Types — EBATT-107 Sprint 1
 *
 * Defines interfaces for hybrid energy system cost analysis.
 * CostResult matches EBATT-106's optimizer interface contract.
 */

// ── Cost Result (EBATT-106 interface contract) ──────────────────────────

/** Output of the cost model, matching EBATT-106 optimizer's expected shape. */
export interface CostResult {
  /** Levelized cost of energy ($/kWh) */
  lcoe: number;
  /** Total capital expenditure ($) */
  totalCapex: number;
  /** Annual fuel cost ($/year) */
  annualFuel: number;
  /** Annual operations & maintenance cost ($/year) */
  annualOM: number;
  /** Net present value of total lifecycle cost ($) */
  lifecycleCost: number;
}

// ── Cost Model Configuration ────────────────────────────────────────────

/** Configurable cost parameters for the cost model. */
export interface CostModelConfig {
  /** PV cost per kWp ($) */
  pvCostPerKWp: number;
  /** Battery cost per kWh ($) */
  battCostPerKWh: number;
  /** Generator cost per kW ($) */
  genCostPerKW: number;
  /** Balance-of-system multiplier on equipment cost (fraction, e.g. 0.20) */
  bosMultiplier: number;
  /** Discount rate for NPV (fraction, e.g. 0.08) */
  discountRate: number;
  /** Project analysis period (years) */
  projectLifetimeYears: number;
  /** Battery replacement interval (years) */
  batteryLifetimeYears: number;
  /** Annual PV O&M as fraction of PV capex */
  pvOMPercent: number;
  /** Annual battery O&M as fraction of battery capex */
  battOMPercent: number;
  /** Generator O&M per runtime hour ($/hour) */
  genOMPerHour: number;
  /** Annual generator O&M as fraction of generator capex */
  genOMPercent: number;
  /** Optional battery capacity override (kWh) — use when engine-derived qmax is available */
  batteryCapacityKwhOverride?: number;
}

// ── Component Cost Breakdown ────────────────────────────────────────────

/** Itemized capital expenditure breakdown. */
export interface ComponentCosts {
  /** PV array capital cost ($) */
  pvCapex: number;
  /** Battery bank capital cost ($) */
  batteryCapex: number;
  /** Generator capital cost ($) */
  generatorCapex: number;
  /** Balance-of-system / installation cost ($) */
  bosCapex: number;
  /** Sum of all capex components ($) */
  totalCapex: number;
}

// ── Annual Operating Costs ──────────────────────────────────────────────

/** Itemized annual operating cost breakdown. */
export interface AnnualOperatingCosts {
  /** Annual fuel cost ($/year) */
  fuel: number;
  /** Annual PV O&M ($/year) */
  pvOM: number;
  /** Annual battery O&M ($/year) */
  batteryOM: number;
  /** Annual generator O&M — fixed fraction ($/year) */
  generatorOMFixed: number;
  /** Annual generator O&M — runtime-based ($/year) */
  generatorOMRuntime: number;
  /** Total annual O&M ($/year) */
  totalOM: number;
  /** Total annual operating cost incl. fuel ($/year) */
  totalAnnual: number;
}

// ── Regional Cost Database ──────────────────────────────────────────────

/** Named regional cost parameter preset. */
export interface RegionalCostPreset {
  /** Human-readable region name */
  name: string;
  /** Region identifier */
  id: string;
  /** Cost parameters for this region */
  config: CostModelConfig;
}
