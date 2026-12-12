/**
 * Bridge layer: maps user-uploaded batteries (EBATT-048) to the BatteryRow shape
 * consumed by the selection engine (EBATT-006A). Handles chemistry normalization,
 * synthetic numeric IDs, and discharge rate fetching.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, BatteryChemistry, DischargeRateMap } from "./schemas";
import type { UserBatteryRow } from "../user-batteries/schemas";
import type { UserDischargeRateRow } from "../user-batteries/queries";
import { getDefaultDimensions, hasMissingDimensions } from "./dimension-defaults";

/** Chemistry normalization map: lowercase alias → canonical BatteryChemistry. */
const CHEMISTRY_ALIASES: Record<string, BatteryChemistry> = {
  vrla: "VRLA",
  "valve regulated lead acid": "VRLA",
  "valve-regulated lead acid": "VRLA",
  agm: "VRLA",
  "absorbed glass mat": "VRLA",
  gel: "VRLA",
  "sealed lead acid": "VRLA",
  sla: "VRLA",
  vla: "VLA",
  "vented lead acid": "VLA",
  "flooded lead acid": "VLA",
  flooded: "VLA",
  lifepo4: "LiFePO4",
  lfp: "LiFePO4",
  "lithium iron phosphate": "LiFePO4",
  "lithium ferro phosphate": "LiFePO4",
  nicd: "NiCd",
  "ni-cd": "NiCd",
  "nickel cadmium": "NiCd",
  "nickel-cadmium": "NiCd",
  nicad: "NiCd",
};

/**
 * Normalize free-text chemistry to BatteryChemistry enum.
 * Returns null for unmatchable values (user battery excluded from selection).
 */
export function normalizeUserChemistry(chemistry: string): BatteryChemistry | null {
  const lower = chemistry.toLowerCase().trim();
  return CHEMISTRY_ALIASES[lower] ?? null;
}

/**
 * Generate a synthetic positive numeric ID from a UUID string.
 * Uses a simple hash to produce a deterministic number.
 * Offset by 1_000_000 to avoid collision with catalog IDs.
 */
export function syntheticNumericId(uuid: string): number {
  let hash = 0;
  for (let i = 0; i < uuid.length; i++) {
    hash = ((hash << 5) - hash + uuid.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) + 1_000_000;
}

/**
 * Map a UserBatteryRow to BatteryRow shape for the selection engine.
 * Uses a synthetic numeric ID. Returns null if chemistry can't be normalized.
 */
export function mapUserBatteryToBatteryRow(
  ub: UserBatteryRow,
): { battery: BatteryRow; sourceId: string; dimensionsEstimated: boolean } | null {
  const chemistry = normalizeUserChemistry(ub.chemistry);
  if (!chemistry) return null;

  const defaults = getDefaultDimensions(chemistry);
  const usedDefaults = hasMissingDimensions(ub.length_mm, ub.width_mm, ub.height_mm);

  const battery: BatteryRow = {
    id: syntheticNumericId(ub.id),
    manufacturer: ub.manufacturer ?? "User Upload",
    model_name: ub.model_name,
    product_range: ub.product_range ?? null,
    chemistry,
    nominal_voltage: ub.nominal_voltage,
    cell_count: ub.cell_count ?? Math.round(ub.nominal_voltage / (chemistry === "LiFePO4" ? 3.2 : 2.0)),
    nominal_capacity_ah: ub.nominal_capacity_ah,
    weight_kg: ub.weight_kg ?? null,
    dimensions: {
      length_mm: ub.length_mm ?? defaults.length_mm,
      width_mm: ub.width_mm ?? defaults.width_mm,
      height_mm: ub.height_mm ?? defaults.height_mm,
    },
    design_life_years: ub.design_life_years ?? null,
  };

  return { battery, sourceId: ub.id, dimensionsEstimated: usedDefaults };
}

/**
 * Build a DischargeRateMap from user discharge rate rows.
 * Same shape as catalog: { "endVoltage": { "durationMinutes": amps } }.
 */
export function buildDischargeRateMap(rates: UserDischargeRateRow[]): DischargeRateMap {
  const map: DischargeRateMap = {};
  for (const r of rates) {
    const voltKey = String(r.end_voltage_vpc);
    if (!map[voltKey]) map[voltKey] = {};
    map[voltKey][String(r.duration_minutes)] = r.amps;
  }
  return map;
}

/**
 * Query user batteries compatible with selection engine requirements.
 * Filters by chemistry (after normalization) and minimum capacity.
 * Returns mapped BatteryRow + DischargeRateMap pairs with source tracking.
 */
export async function getUserBatteriesForSelection(
  db: D1Database,
  userId: string,
  chemistryFilter?: BatteryChemistry,
  minCapacity?: number,
): Promise<Array<{ battery: BatteryRow; rates: DischargeRateMap; source: "user"; sourceId: string; dimensionsEstimated: boolean }>> {
  const batteries = await db
    .prepare("SELECT * FROM user_batteries WHERE user_id = ? ORDER BY created_at DESC")
    .bind(userId)
    .all<UserBatteryRow>();

  const rows = batteries.results ?? [];
  const results: Array<{ battery: BatteryRow; rates: DischargeRateMap; source: "user"; sourceId: string; dimensionsEstimated: boolean }> = [];

  for (const ub of rows) {
    const mapped = mapUserBatteryToBatteryRow(ub);
    if (!mapped) continue;

    // Chemistry filter
    if (chemistryFilter && mapped.battery.chemistry !== chemistryFilter) continue;

    // Minimum capacity filter
    if (minCapacity !== undefined && mapped.battery.nominal_capacity_ah < minCapacity) continue;

    // Fetch discharge rates
    const rateRows = await db
      .prepare(
        "SELECT * FROM user_discharge_rates WHERE user_battery_id = ? ORDER BY end_voltage_vpc ASC, duration_minutes ASC",
      )
      .bind(ub.id)
      .all<UserDischargeRateRow>();

    const rates = buildDischargeRateMap(rateRows.results ?? []);
    results.push({ battery: mapped.battery, rates, source: "user", sourceId: mapped.sourceId, dimensionsEstimated: mapped.dimensionsEstimated });
  }

  return results;
}
