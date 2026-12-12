/**
 * EBATT-684 Sprint 4 (spec §2.4, §4.8): resolve a published standard system's charger and battery
 * model strings to catalogue products. Exact string match, `LIMIT 2`, and a ref only when exactly
 * one row matches; zero or several candidates leave the ref null. A null model string skips its
 * query. D1 errors propagate, so the escalation route answers 500 with nothing written.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { EscalationRow } from "@/lib/project-context/dc-origin";
import type { DcProductRefs } from "./escalation";

const CHARGER_SQL = `SELECT id, voltage_dc FROM power_components
 WHERE component_type = 'rectifier_module' AND tenant_id IS NULL AND model_number = ?1
   AND (?2 IS NULL OR manufacturer_id = ?2)
 LIMIT 2`;

const BATTERY_SQL = `SELECT b.id, b.model_name, b.chemistry, b.nominal_voltage, b.nominal_capacity_ah,
       b.length_mm, b.width_mm, b.height_mm, m.name AS manufacturer_name
  FROM batteries b
  JOIN manufacturers m ON m.id = b.manufacturer_id
 WHERE b.model_name = ?1 AND b.tenant_id = 'ebatt' AND b.deactivated_at IS NULL
 LIMIT 2`;

interface ChargerDbRow {
  id: string;
  voltage_dc: number | null;
}

interface BatteryDbRow {
  id: number;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  manufacturer_name: string;
}

async function resolveCharger(db: D1Database, row: EscalationRow): Promise<DcProductRefs["charger"]> {
  if (row.chargerModel === null) return null;
  const { results = [] } = await db
    .prepare(CHARGER_SQL)
    .bind(row.chargerModel, row.manufacturerId)
    .all<ChargerDbRow>();
  return results.length === 1 ? { componentId: results[0].id, voltageDc: results[0].voltage_dc } : null;
}

async function resolveBattery(db: D1Database, row: EscalationRow): Promise<DcProductRefs["battery"]> {
  if (row.batteryModel === null) return null;
  const { results = [] } = await db.prepare(BATTERY_SQL).bind(row.batteryModel).all<BatteryDbRow>();
  if (results.length !== 1) return null;
  const b = results[0];
  return {
    // batteries.id is INTEGER (0003_battery-tables.sql); the studio form holds it as a string.
    batteryId: String(b.id),
    model: b.model_name,
    manufacturer: b.manufacturer_name,
    chemistry: b.chemistry,
    nominalVoltageV: b.nominal_voltage,
    capacityAh: b.nominal_capacity_ah,
    widthMm: b.width_mm,
    // Depth is the catalogue length, the BatterySendData convention (batteries/send-to-studio.ts).
    depthMm: b.length_mm,
    heightMm: b.height_mm,
  };
}

/** Both refs for an escalated row; each is null unless exactly one catalogue row matches. */
export async function resolveDcProductRefs(db: D1Database, row: EscalationRow): Promise<DcProductRefs> {
  const charger = await resolveCharger(db, row);
  const battery = await resolveBattery(db, row);
  return { charger, battery };
}
