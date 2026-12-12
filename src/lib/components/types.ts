/**
 * power_components catalogue contracts (EBATT-570; ADR-022; PRD v2 §4.1 as
 * amended by §0.4 A6). Client-safe plain data. Imports NOTHING: the seed
 * generator loads this module (via schemas.ts) under tsx with no `@/` alias.
 */

/** PRD v2 §1 initial vocabulary; CHECK-free TEXT in D1, additive here (§5). */
export const COMPONENT_TYPES = [
  "rectifier_module", "subrack", "dc_distribution", "battery_changeover",
  "meter_panel", "ac_changeover", "mccb_panel", "bms_panel", "inverter_space",
  "controller", // EBATT-603: a system controller; BOM-only, never RU-placed (EQUIPMENT_PANEL_TYPES)
  "bus_tie", "battery_isolator", "battery_fuse", "lvd", // EBATT-625: switching devices; catalogue-only, never RU-placed
] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

/** NetBox devicetype-library `airflow` vocabulary (A6). */
export const AIRFLOWS = [
  "front-to-rear", "rear-to-front", "left-to-right", "right-to-left",
  "side-to-rear", "passive", "mixed",
] as const;
export type Airflow = (typeof AIRFLOWS)[number];

/** NetBox `weight_unit` vocabulary (A6). The API exposes kg (convert on read). */
export const WEIGHT_UNITS = ["kg", "g", "lb", "oz"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];
/** Exact by definition: 1 lb = 0.45359237 kg, 1 oz = 1/16 lb. */
export const WEIGHT_UNIT_TO_KG: Record<WeightUnit, number> = {
  kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125,
};

/** Catalogue curation state; seeded rows start 'unreviewed' (DDL default). */
export const COMPONENT_REVIEW_STATUSES = ["unreviewed", "verified", "flagged"] as const;
export type ComponentReviewStatus = (typeof COMPONENT_REVIEW_STATUSES)[number];

/** Whether a sub-rack brings its own system controller (EBATT-603, migration 0083). NULL in D1
 *  = not a shelf, or not known; the equipment BOM then keeps SYSTEM_CONTROLLER_ADVISORY. */
export const CONTROLLER_PROVISIONS = ["integrated", "slot", "external"] as const;
export type ControllerProvision = (typeof CONTROLLER_PROVISIONS)[number];

/** The 0083 controller row a derived design adds for a shelf's provision; 'integrated' adds none.
 *  (judgement) Keyed by provision alone because every 'slot'/'external' shelf in 0083 is Flatpack S,
 *  supervised by a Smartpack S: the plug-in fills the C+5R controller position, the panel mount
 *  serves the 6R shelf. A 'slot'/'external' shelf of another series must change this mapping (and
 *  its tests) before it is seeded. Decided by controller_provision, never by component names. */
export const PROVISION_CONTROLLER_IDS: Readonly<Record<Exclude<ControllerProvision, "integrated">, string>> = {
  slot: "eltek-smartpack-s",
  external: "eltek-smartpack-s-panelmount",
};

/** Table columns of migration 0079 in DDL order. The DDL test fences this list
 *  both ways; the seed generator INSERTs it minus description/created_at. */
export const POWER_COMPONENT_COLUMNS = [
  "id", "component_type", "sector", "tenant_id", "manufacturer_id", "model_number",
  "name", "description", "series", "u_height", "is_full_depth", "airflow",
  "slot_width_units", "height_mm", "width_mm", "depth_mm", "weight", "weight_unit",
  "heat_load_w", "voltage_dc", "current_a", "power_w", "input_phase", "efficiency_pct",
  "module_slots", "accepts_module_series", "indicative_price", "currency",
  "source_citation", "review_status", "data_vintage", "created_at",
] as const satisfies readonly (keyof PowerComponentRow)[];

/** Migration 0084 (EBATT-625): switching-device ratings, entered by hand from a vendor datasheet and
 *  served as entered. Outside POWER_COMPONENT_COLUMNS (the 0079 DDL fence and the 0080 seed generator),
 *  as 0083 did for controller_provision; WRITE_COLUMNS appends them (queries.ts). */
export const COMPONENT_RATING_COLUMNS = [
  "breaking_capacity_ka", "poles", "trip_characteristic",
] as const satisfies readonly (keyof PowerComponentRow)[];

/** The 33-column CSV contract: the 30 A6 columns (plan A6 / PRD v2 Appendix A), then
 *  COMPONENT_RATING_COLUMNS (EBATT-625 DP2: strict; a 30-column file is rejected). `manufacturer` is
 *  a name resolved to manufacturer_id; `description` is admin-edit only. */
export const COMPONENT_CSV_COLUMNS = [
  "id", "component_type", "sector", "tenant_id", "manufacturer", "model_number",
  "name", "series", "u_height", "is_full_depth", "airflow", "slot_width_units",
  "height_mm", "width_mm", "depth_mm", "weight", "weight_unit", "heat_load_w",
  "voltage_dc", "current_a", "power_w", "input_phase", "efficiency_pct",
  "module_slots", "accepts_module_series", "indicative_price", "currency",
  "source_citation", "review_status", "data_vintage",
  ...COMPONENT_RATING_COLUMNS,
] as const;

/** One power_components row as D1 returns it, plus manufacturer_name from the
 *  manufacturers JOIN every read does (queries.ts). Vocabulary columns stay
 *  `string`: D1 has no CHECKs, so narrowing happens in rowToComponentInput. */
export interface PowerComponentRow {
  id: string;
  component_type: string;
  sector: string;
  tenant_id: string | null;
  manufacturer_id: number;
  manufacturer_name: string;
  model_number: string;
  name: string;
  description: string | null;
  series: string | null;
  u_height: number | null;
  is_full_depth: number | null;
  airflow: string | null;
  slot_width_units: number | null;
  height_mm: number | null;
  width_mm: number | null;
  depth_mm: number | null;
  weight: number | null;
  weight_unit: string | null;
  heat_load_w: number | null;
  voltage_dc: number | null;
  current_a: number | null;
  power_w: number | null;
  input_phase: number | null;
  efficiency_pct: number | null;
  module_slots: number | null;
  accepts_module_series: string | null;
  indicative_price: number | null;
  currency: string | null;
  source_citation: string;
  review_status: string;
  data_vintage: string;
  created_at: number;
  /** Migration 0083 (EBATT-603). Optional: a row read before 0083, and fixtures built from
   *  POWER_COMPONENT_COLUMNS, lack it; undefined and null both mean "unknown". Deliberately NOT
   *  in POWER_COMPONENT_COLUMNS (the 0079 DDL fence, WRITE_COLUMNS, the seed generator). */
  controller_provision?: string | null;
  /** Migration 0084 (EBATT-625). Optional for the controller_provision reason: rows read before 0084, and
   *  fixtures built from POWER_COMPONENT_COLUMNS, lack them; undefined and null both mean "not entered". */
  breaking_capacity_ka?: number | null;
  poles?: number | null;
  trip_characteristic?: string | null;
  /** Migration 0102 (EBATT-711). The internal pointer to this row's newest catalogue_reviews
   *  record; `SELECT pc.*` reads carry it, but it must never reach the wire (RA-625b pins the
   *  power-component key set). Deliberately NOT in POWER_COMPONENT_COLUMNS, out of
   *  PowerComponentInput, and stripped by rowToComponentInput. */
  last_review_id?: number | null;
}

/** API + engine shape: GET /api/v1/components rows; the DSC-P2 RU-slotting input. */
export interface PowerComponentInput
  extends Omit<
    PowerComponentRow,
    "component_type" | "is_full_depth" | "airflow" | "weight_unit" | "accepts_module_series" | "review_status"
    | "controller_provision" | "last_review_id" | (typeof COMPONENT_RATING_COLUMNS)[number]
  > {
  component_type: ComponentType;
  is_full_depth: boolean | null;
  airflow: Airflow | null;
  weight_unit: WeightUnit | null;
  /** weight × WEIGHT_UNIT_TO_KG[weight_unit]; null when either is null (A6). */
  weight_kg: number | null;
  accepts_module_series: string[] | null;
  review_status: ComponentReviewStatus;
  /** EBATT-603. Present only for a known provision: omitted, never null, on the wire. */
  controller_provision?: ControllerProvision;
  /** EBATT-625 (DP3b). Each present only when entered: omitted, never null, on the wire. */
  breaking_capacity_ka?: number;
  poles?: number;
  trip_characteristic?: string;
}

/** Type guard: `value` is a member of the closed vocabulary `vocab`. */
function isOneOf<T extends string>(vocab: readonly T[], value: string): value is T {
  return (vocab as readonly string[]).includes(value);
}

/** accepts_module_series TEXT → string[]; `undefined` = malformed. */
function parseSeriesList(text: string | null): string[] | null | undefined {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every((s) => typeof s === "string") ? parsed : undefined;
  } catch {
    // Handled, not swallowed: a JSON parse failure IS the "malformed" sentinel.
    return undefined;
  }
}

/** D1 row → PowerComponentInput. Returns null and NEVER throws when a vocabulary
 *  column holds an unknown value or accepts_module_series is not a JSON string
 *  array: the DDL has no CHECKs, so a hand-edited row must not reach an engine.
 *  Callers drop and log such rows (queries.ts mapRows). The same holds when
 *  controller_provision holds a value outside CONTROLLER_PROVISIONS; NULL/absent
 *  controller_provision is omitted from the result. NULL/absent ratings (0084) are
 *  omitted too, so a row with no ratings keeps its pre-0084 shape. last_review_id (0102)
 *  is internal and is stripped here, never omitted-or-null on the wire: it simply has no key. */
export function rowToComponentInput(row: PowerComponentRow): PowerComponentInput | null {
  const {
    controller_provision: provision, breaking_capacity_ka: ka, poles, trip_characteristic: trip,
    last_review_id: _lastReviewId, ...data
  } = row;
  const { component_type: type, review_status: status, airflow, weight_unit: unit } = data;
  const series = parseSeriesList(data.accepts_module_series);
  if (series === undefined || !isOneOf(COMPONENT_TYPES, type) || !isOneOf(COMPONENT_REVIEW_STATUSES, status)) return null;
  if ((airflow !== null && !isOneOf(AIRFLOWS, airflow)) || (unit !== null && !isOneOf(WEIGHT_UNITS, unit))) return null;
  if (provision != null && !isOneOf(CONTROLLER_PROVISIONS, provision)) return null;
  return {
    ...data,
    component_type: type,
    review_status: status,
    airflow: airflow as Airflow | null,
    weight_unit: unit as WeightUnit | null,
    is_full_depth: data.is_full_depth === null ? null : data.is_full_depth === 1,
    weight_kg: data.weight === null || unit === null ? null : data.weight * WEIGHT_UNIT_TO_KG[unit as WeightUnit],
    accepts_module_series: series,
    // Omit-never-null on the wire (EBATT-603): the key exists only for a known provision.
    ...(provision != null ? { controller_provision: provision as ControllerProvision } : {}),
    // Omit-never-null (EBATT-625 DP3b): a row with no ratings keeps its pre-0084 bytes.
    ...(ka != null ? { breaking_capacity_ka: ka } : {}),
    ...(poles != null ? { poles } : {}),
    ...(trip != null ? { trip_characteristic: trip } : {}),
  };
}
