/**
 * power_components write-boundary Zod (EBATT-570 Sprint 2): the PRD v2 §4.1
 * per-class table (A6: ru_height read as u_height) + the heat_load_w rule.
 * The single gate for every writer (the seed generator now; CSV import and
 * POST in DSC-P1-S2) because the DDL carries no CHECKs. Imports only zod and
 * ./types (no `@/` alias): the generator loads it under tsx.
 */
import { z } from "zod";
import {
  AIRFLOWS, COMPONENT_REVIEW_STATUSES, COMPONENT_TYPES, WEIGHT_UNITS, type ComponentType,
  type COMPONENT_RATING_COLUMNS,
} from "./types";

const nullable = <T extends z.ZodTypeAny>(schema: T): z.ZodDefault<z.ZodNullable<T>> =>
  schema.nullable().default(null);
const positive = (): z.ZodDefault<z.ZodNullable<z.ZodNumber>> => nullable(z.number().finite().positive());
const count = (): z.ZodDefault<z.ZodNullable<z.ZodNumber>> => nullable(z.number().int().positive());

/** (judgement) IEC 60947-2/-3 switching devices are built with 1–4 poles, and DC isolators also wire poles
 *  in series for a higher string voltage: 8 leaves that headroom while rejecting a typo such as 22. */
export const MAX_POLES = 8;
/** (judgement) Curve letters (IEC 60898-1 B/C/D) and fuse classes (IEC 60269 gG/aM, UL 248 Class T/J/CC)
 *  fit well inside 64 characters; a pasted paragraph does not. */
export const MAX_TRIP_CHARACTERISTIC_LENGTH = 64;
/** DP1 (EBATT-625): a spreadsheet reads a cell opening with =, +, -, @, tab or CR as a formula. Checked on
 *  the raw value, before trim, so leading whitespace cannot hide it. #1342 covers the other 30 columns. */
export const NO_FORMULA_LEAD = /^(?![\t\r]|\s*[=+\-@])/;

/** EBATT-625 rating fields (migration 0084), non-null forms. DISTSWMODEL's hand-entered devices reuse them. */
export const RATING_FIELD_SCHEMAS = {
  breaking_capacity_ka: z.number().finite().positive(),
  poles: z.number().int().min(1).max(MAX_POLES),
  trip_characteristic: z.string()
    .regex(NO_FORMULA_LEAD, "must not start with =, +, -, @, tab or CR: a spreadsheet would read it as a formula")
    .trim().min(1).max(MAX_TRIP_CHARACTERISTIC_LENGTH),
} satisfies Record<(typeof COMPONENT_RATING_COLUMNS)[number], z.ZodTypeAny>;

/** One catalogue row in CSV/column vocabulary (snake_case = DB = NetBox names). */
export const componentCreateBaseSchema = z.object({
  id: z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "id must be a lowercase-hyphen slug"),
  component_type: z.enum(COMPONENT_TYPES),
  sector: z.string().trim().min(1).max(40).default("dc_power"),
  tenant_id: nullable(z.string().trim().min(1).max(64)),
  manufacturer: z.string().trim().min(1).max(120),
  model_number: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(300),
  description: nullable(z.string().max(4000)),
  series: nullable(z.string().trim().min(1).max(120)),
  u_height: nullable(z.number().positive().multipleOf(0.5)),
  is_full_depth: nullable(z.boolean()),
  airflow: nullable(z.enum(AIRFLOWS)),
  slot_width_units: count(),
  height_mm: positive(),
  width_mm: positive(),
  depth_mm: positive(),
  weight: positive(),
  weight_unit: nullable(z.enum(WEIGHT_UNITS)),
  heat_load_w: nullable(z.number().finite().min(0)),
  voltage_dc: positive(),
  current_a: positive(),
  power_w: positive(),
  input_phase: nullable(z.union([z.literal(1), z.literal(3)])),
  efficiency_pct: nullable(z.number().gt(0).lte(100)),
  module_slots: count(),
  accepts_module_series: nullable(z.array(z.string().trim().min(1)).min(1)),
  indicative_price: nullable(z.number().finite().min(0)),
  currency: nullable(z.string().regex(/^[A-Z]{3}$/)),
  source_citation: z.string().trim().min(1),
  review_status: z.enum(COMPONENT_REVIEW_STATUSES).default("unreviewed"),
  data_vintage: z.string().trim().min(1).max(40),
  // EBATT-625 (migration 0084): switching-device ratings as entered; nullable, never required by class.
  breaking_capacity_ka: nullable(RATING_FIELD_SCHEMAS.breaking_capacity_ka),
  poles: nullable(RATING_FIELD_SCHEMAS.poles),
  trip_characteristic: nullable(RATING_FIELD_SCHEMAS.trip_characteristic),
});
type ComponentBase = z.output<typeof componentCreateBaseSchema>;

const RACK_PANEL: readonly (keyof ComponentBase)[] = ["u_height", "depth_mm"];
/** PRD v2 §4.1 per-class "required" column (A6: ru_height → u_height). */
export const REQUIRED_BY_CLASS: Record<ComponentType, readonly (keyof ComponentBase)[]> = {
  rectifier_module: ["power_w", "voltage_dc", "series", "slot_width_units", "efficiency_pct", "depth_mm"],
  subrack: ["u_height", "module_slots", "accepts_module_series", "depth_mm"],
  mccb_panel: RACK_PANEL, dc_distribution: RACK_PANEL, meter_panel: RACK_PANEL, bms_panel: RACK_PANEL,
  ac_changeover: RACK_PANEL, battery_changeover: RACK_PANEL, inverter_space: RACK_PANEL,
  controller: [], // EBATT-603: BOM-only, never RU-placed; no per-class column required (judgement)
  bus_tie: [], battery_isolator: [], battery_fuse: [], lvd: [], // EBATT-625: catalogue-only, never RU-placed; no class column required (judgement)
};

/** PRD v2 §4.1: power_w × (100/efficiency_pct − 1), rounded to 0.1 W. */
export function deriveHeatLoadW(powerW: number | null, efficiencyPct: number | null): number | null {
  if (powerW === null || efficiencyPct === null) return null;
  return Math.round(powerW * (100 / efficiencyPct - 1) * 10) / 10;
}

/** Base schema + per-class required/forbidden fields, then heat_load_w derived when absent. */
export const componentCreateSchema = componentCreateBaseSchema
  .superRefine((c, ctx) => {
    const issue = (path: string, message: string): void =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    for (const field of REQUIRED_BY_CLASS[c.component_type]) {
      if (c[field] === null) issue(field, `${field} is required for ${c.component_type}`);
    }
    if (c.component_type === "rectifier_module") {
      if (c.u_height !== null) issue("u_height", "a rectifier_module lives in a sub-rack: u_height must be empty");
      if (c.is_full_depth !== null) issue("is_full_depth", "a rectifier_module has no is_full_depth (A6)");
    }
    if ((c.weight === null) !== (c.weight_unit === null)) issue("weight_unit", "weight and weight_unit are set together (A6)");
  })
  .transform((c) => ({ ...c, heat_load_w: c.heat_load_w ?? deriveHeatLoadW(c.power_w, c.efficiency_pct) }));
/** A validated catalogue row with defaults applied and heat_load_w derived. */
export type ComponentCreate = z.output<typeof componentCreateSchema>;

/** GET /api/v1/components query (PRD v2 §4.1 API contract). */
export const listComponentsQuerySchema = z.object({
  type: z.enum(COMPONENT_TYPES).optional(),
  sector: z.string().trim().min(1).max(40).default("dc_power"),
  review_status: z.union([z.literal("all"), z.enum(COMPONENT_REVIEW_STATUSES)]).default("all"),
  series: z.string().trim().min(1).max(120).optional(),
});
