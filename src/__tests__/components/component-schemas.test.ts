import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  componentCreateBaseSchema, componentCreateSchema, deriveHeatLoadW, REQUIRED_BY_CLASS,
} from "@/lib/components/schemas";
import { COMPONENT_TYPES, type ComponentType } from "@/lib/components/types";

type Input = z.input<typeof componentCreateBaseSchema>;

const COMMON = {
  manufacturer: "Eltek", model_number: "241115.105", source_citation: "test", data_vintage: "public-2026-10",
} as const;
const RECTIFIER: Input = {
  ...COMMON, id: "eltek-flatpack2-48-2000-he", component_type: "rectifier_module",
  name: "Flatpack2 48/2000 HE", series: "Flatpack2", slot_width_units: 1, depth_mm: 327,
  power_w: 2000, voltage_dc: 48, efficiency_pct: 96.5,
};
const SUBRACK: Input = {
  ...COMMON, id: "eltek-subrack-1u", component_type: "subrack", name: "1U sub-rack",
  u_height: 1, module_slots: 3, accepts_module_series: ["Flatpack S"], depth_mm: 300,
};
const PANEL = (type: ComponentType): Input => ({
  ...COMMON, id: `panel-${type.replace(/_/g, "-")}`, component_type: type, name: `${type} panel`,
  u_height: 1, depth_mm: 200,
});
const RACK_PANEL_TYPES: ComponentType[] = [
  "mccb_panel", "dc_distribution", "meter_panel", "bms_panel", "ac_changeover", "battery_changeover", "inverter_space",
];

function issuePaths(input: unknown): string[] {
  const result = componentCreateSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

function omit(input: Input, key: keyof Input): Input {
  const copy: Record<string, unknown> = { ...input };
  delete copy[key];
  return copy as Input;
}

describe("componentCreateSchema (EBATT-570 Sprint 2)", () => {
  it("should apply defaults when a minimal rectifier parses", () => {
    const parsed = componentCreateSchema.parse(RECTIFIER);
    expect(parsed.sector).toBe("dc_power");
    expect(parsed.review_status).toBe("unreviewed");
    expect(parsed.tenant_id).toBeNull();
    expect(parsed.description).toBeNull();
  });

  it("should derive heat_load_w when absent and keep an explicit value", () => {
    expect(componentCreateSchema.parse(RECTIFIER).heat_load_w).toBe(72.5);
    expect(componentCreateSchema.parse({ ...RECTIFIER, heat_load_w: 80 }).heat_load_w).toBe(80);
    expect(componentCreateSchema.parse({ ...SUBRACK, power_w: 100 }).heat_load_w).toBeNull();
    expect(deriveHeatLoadW(null, 96.5)).toBeNull();
  });

  it.each(REQUIRED_BY_CLASS.rectifier_module)("should reject a rectifier when %s is null", (field) => {
    expect(issuePaths({ ...RECTIFIER, [field]: null })).toContain(field);
  });

  it("should reject a rectifier carrying u_height or is_full_depth", () => {
    expect(issuePaths({ ...RECTIFIER, u_height: 1 })).toContain("u_height");
    expect(issuePaths({ ...RECTIFIER, is_full_depth: false })).toContain("is_full_depth");
  });

  it("should enforce the sub-rack required fields", () => {
    expect(componentCreateSchema.safeParse({ ...SUBRACK, accepts_module_series: [] }).success).toBe(false);
    expect(issuePaths(omit(SUBRACK, "module_slots"))).toContain("module_slots");
    expect(issuePaths(SUBRACK)).toEqual([]);
  });

  it.each(RACK_PANEL_TYPES)("should require only u_height and depth_mm for %s", (type) => {
    expect(issuePaths(PANEL(type))).toEqual([]);
    expect(issuePaths(omit(PANEL(type), "u_height"))).toContain("u_height");
    expect(issuePaths(omit(PANEL(type), "depth_mm"))).toContain("depth_mm");
  });

  it("should accept u_height in half-U steps only", () => {
    expect(issuePaths({ ...PANEL("mccb_panel"), u_height: 1.5 })).toEqual([]);
    expect(issuePaths({ ...PANEL("mccb_panel"), u_height: 1.25 })).toContain("u_height");
    expect(issuePaths({ ...PANEL("mccb_panel"), u_height: 0 })).toContain("u_height");
  });

  it("should require weight and weight_unit together", () => {
    expect(issuePaths({ ...RECTIFIER, weight: 2 })).toContain("weight_unit");
    expect(issuePaths({ ...RECTIFIER, weight_unit: "kg" })).toContain("weight_unit");
    expect(issuePaths({ ...RECTIFIER, weight: 2, weight_unit: "stone" })).toContain("weight_unit");
    expect(issuePaths({ ...RECTIFIER, weight: 1.95, weight_unit: "kg" })).toEqual([]);
  });

  it("should reject values outside the vocabularies", () => {
    expect(issuePaths({ ...RECTIFIER, airflow: "top-to-bottom" })).toContain("airflow");
    expect(issuePaths({ ...RECTIFIER, component_type: "ups" })).toContain("component_type");
  });

  it("should reject an id that is not a lowercase-hyphen slug", () => {
    expect(issuePaths({ ...RECTIFIER, id: "Eltek FP2" })).toContain("id");
  });

  it("should define a required-field rule for every component type", () => {
    expect(new Set(Object.keys(REQUIRED_BY_CLASS))).toEqual(new Set(COMPONENT_TYPES));
  });
});
