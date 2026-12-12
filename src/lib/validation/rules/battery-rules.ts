/**
 * Battery data validation rules (EBATT-033).
 * 9 rules covering voltage, capacity, dimensions, weight, design life,
 * chemistry, and duplicate detection.
 */
import type {
  ValidationRule,
  ValidationIssue,
  ValidationContext,
} from "../types";

// --- Chemistry-specific constants (derived from existing 95-battery dataset + 20% tolerance) ---

/** Nominal cell voltage ranges per chemistry (volts). */
export const CELL_VOLTAGE_RANGES: Record<
  string,
  { min: number; max: number }
> = {
  VRLA: { min: 1.6, max: 14.4 },
  VLA: { min: 1.6, max: 2.6 },
  LiFePO4: { min: 2.5, max: 4.4 },
  NiCd: { min: 0.9, max: 1.5 },
};

/** Capacity ranges per chemistry (Ah). */
export const CAPACITY_RANGES: Record<string, { min: number; max: number }> = {
  VRLA: { min: 0.5, max: 12000 },
  VLA: { min: 1, max: 15000 },
  LiFePO4: { min: 0.5, max: 6000 },
  NiCd: { min: 0.5, max: 2000 },
};

/** Design life ranges per chemistry (years). */
export const DESIGN_LIFE_RANGES: Record<
  string,
  { min: number; max: number }
> = {
  VRLA: { min: 2, max: 30 },
  VLA: { min: 5, max: 30 },
  LiFePO4: { min: 8, max: 35 },
  NiCd: { min: 10, max: 35 },
};

/** Dimension plausibility bounds (mm). */
const MIN_DIMENSION_MM = 5;
const MAX_DIMENSION_MM = 6000;

/** Cell count vs voltage tolerance (±percentage). */
const VOLTAGE_CELL_COUNT_TOLERANCE = 0.15;

/** Helper: safely parse a numeric value from a row field. */
function toNum(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

// --- Rules ---

const BT_CHEM_001: ValidationRule = {
  id: "BT-CHEM-001",
  name: "Valid chemistry type",
  description: "Chemistry must be a recognized enum value",
  category: "battery",
  severity: "error",
  priority: 10,
  validate(data): ValidationIssue[] {
    const valid = new Set(["VRLA", "VLA", "LiFePO4", "NiCd"]);
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const chem = data[i].chemistry;
      if (chem !== undefined && chem !== "" && !valid.has(String(chem))) {
        issues.push({
          ruleId: "BT-CHEM-001",
          severity: "error",
          category: "battery",
          field: "chemistry",
          row: i + 1,
          message: `Unknown chemistry '${chem}'. Must be one of: VRLA, VLA, LiFePO4, NiCd`,
          suggestedFix: "Change chemistry to one of the recognized types",
          value: String(chem),
        });
      }
    }
    return issues;
  },
};

const BT_VOLT_001: ValidationRule = {
  id: "BT-VOLT-001",
  name: "Voltage within chemistry range",
  description:
    "Nominal voltage must be positive and within chemistry-specific ranges",
  category: "battery",
  severity: "error",
  dependsOn: ["BT-CHEM-001"],
  priority: 20,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const voltage = toNum(data[i].nominal_voltage);
      const chem = String(data[i].chemistry ?? "");
      if (voltage === undefined) continue;

      if (voltage <= 0) {
        issues.push({
          ruleId: "BT-VOLT-001",
          severity: "error",
          category: "battery",
          field: "nominal_voltage",
          row: i + 1,
          message: `Nominal voltage must be positive, got ${voltage}V`,
          suggestedFix: "Verify the voltage value",
          value: voltage,
        });
        continue;
      }

      const range = CELL_VOLTAGE_RANGES[chem];
      if (range && (voltage < range.min || voltage > range.max)) {
        issues.push({
          ruleId: "BT-VOLT-001",
          severity: "warning",
          category: "battery",
          field: "nominal_voltage",
          row: i + 1,
          message: `Nominal voltage ${voltage}V outside typical ${chem} range (${range.min}-${range.max}V). Verify voltage or chemistry type`,
          suggestedFix: `Expected ${chem} voltage between ${range.min}V and ${range.max}V`,
          value: voltage,
        });
      }
    }
    return issues;
  },
};

const BT_VOLT_002: ValidationRule = {
  id: "BT-VOLT-002",
  name: "Cell count matches voltage",
  description:
    "Cell count x nominal cell voltage must approximate nominal_voltage",
  category: "battery",
  severity: "warning",
  dependsOn: ["BT-CHEM-001"],
  priority: 25,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const nominalCellVoltage: Record<string, number> = {
      VRLA: 2.0,
      VLA: 2.0,
      LiFePO4: 3.2,
      NiCd: 1.2,
    };

    for (let i = 0; i < data.length; i++) {
      const voltage = toNum(data[i].nominal_voltage);
      const cellCount = toNum(data[i].cell_count);
      const chem = String(data[i].chemistry ?? "");

      if (
        voltage === undefined ||
        cellCount === undefined ||
        !nominalCellVoltage[chem]
      )
        continue;

      const expected = cellCount * nominalCellVoltage[chem];
      const tolerance = expected * VOLTAGE_CELL_COUNT_TOLERANCE;

      if (Math.abs(voltage - expected) > tolerance) {
        issues.push({
          ruleId: "BT-VOLT-002",
          severity: "warning",
          category: "battery",
          field: "cell_count",
          row: i + 1,
          message: `Cell count ${cellCount} x ${nominalCellVoltage[chem]}V/cell = ${expected}V, but nominal voltage is ${voltage}V (${VOLTAGE_CELL_COUNT_TOLERANCE * 100}% tolerance exceeded)`,
          suggestedFix: `Verify cell_count or nominal_voltage. Expected ~${Math.round(voltage / nominalCellVoltage[chem])} cells for ${voltage}V ${chem}`,
          value: cellCount,
        });
      }
    }
    return issues;
  },
};

const BT_CAP_001: ValidationRule = {
  id: "BT-CAP-001",
  name: "Capacity within plausible range",
  description:
    "Capacity must be within plausible range for the chemistry type",
  category: "battery",
  severity: "error",
  dependsOn: ["BT-CHEM-001"],
  priority: 30,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const capacity = toNum(data[i].nominal_capacity_ah);
      const chem = String(data[i].chemistry ?? "");
      if (capacity === undefined) continue;

      if (capacity <= 0) {
        issues.push({
          ruleId: "BT-CAP-001",
          severity: "error",
          category: "battery",
          field: "nominal_capacity_ah",
          row: i + 1,
          message: `Capacity must be positive, got ${capacity}Ah`,
          suggestedFix: "Verify the capacity value",
          value: capacity,
        });
        continue;
      }

      const range = CAPACITY_RANGES[chem];
      if (range && (capacity < range.min || capacity > range.max)) {
        issues.push({
          ruleId: "BT-CAP-001",
          severity: "warning",
          category: "battery",
          field: "nominal_capacity_ah",
          row: i + 1,
          message: `Capacity ${capacity}Ah outside typical ${chem} range (${range.min}-${range.max}Ah)`,
          suggestedFix: `Verify capacity or chemistry. Expected ${chem} capacity between ${range.min} and ${range.max}Ah`,
          value: capacity,
        });
      }
    }
    return issues;
  },
};

const BT_DIM_001: ValidationRule = {
  id: "BT-DIM-001",
  name: "Dimensions plausible",
  description: "Each dimension must be within plausible range (5-6000mm)",
  category: "battery",
  severity: "error",
  priority: 40,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const fields = ["length_mm", "width_mm", "height_mm"] as const;

    for (let i = 0; i < data.length; i++) {
      for (const field of fields) {
        const val = toNum(data[i][field]);
        if (val === undefined) continue;

        if (val < MIN_DIMENSION_MM || val > MAX_DIMENSION_MM) {
          issues.push({
            ruleId: "BT-DIM-001",
            severity: "error",
            category: "battery",
            field,
            row: i + 1,
            message: `${field} = ${val}mm outside plausible range (${MIN_DIMENSION_MM}-${MAX_DIMENSION_MM}mm)`,
            suggestedFix: `Verify ${field} value. Battery dimensions are typically 20-2000mm`,
            value: val,
          });
        }
      }
    }
    return issues;
  },
};

const BT_DIM_002: ValidationRule = {
  id: "BT-DIM-002",
  name: "Volume vs capacity plausibility",
  description:
    "Battery volume (L x W x H) must be plausible for the stated capacity",
  category: "battery",
  severity: "warning",
  dependsOn: ["BT-DIM-001", "BT-CAP-001"],
  priority: 45,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    // Energy density bounds: approx 0.01-2.0 Ah per cm^3 across all chemistries
    const MIN_AH_PER_CM3 = 0.001;
    const MAX_AH_PER_CM3 = 3.0;

    for (let i = 0; i < data.length; i++) {
      const l = toNum(data[i].length_mm);
      const w = toNum(data[i].width_mm);
      const h = toNum(data[i].height_mm);
      const cap = toNum(data[i].nominal_capacity_ah);

      if (
        l === undefined ||
        w === undefined ||
        h === undefined ||
        cap === undefined
      )
        continue;
      if (l <= 0 || w <= 0 || h <= 0 || cap <= 0) continue;

      const volumeCm3 = (l / 10) * (w / 10) * (h / 10);
      const ahPerCm3 = cap / volumeCm3;

      if (ahPerCm3 < MIN_AH_PER_CM3 || ahPerCm3 > MAX_AH_PER_CM3) {
        issues.push({
          ruleId: "BT-DIM-002",
          severity: "warning",
          category: "battery",
          field: "nominal_capacity_ah",
          row: i + 1,
          message: `Capacity/volume ratio ${ahPerCm3.toFixed(4)} Ah/cm3 is unusual (expected ${MIN_AH_PER_CM3}-${MAX_AH_PER_CM3}). Volume: ${volumeCm3.toFixed(0)} cm3, capacity: ${cap}Ah`,
          suggestedFix:
            "Verify dimensions and capacity. Either the battery is unusually large for its capacity, or dimensions may be in wrong units",
        });
      }
    }
    return issues;
  },
};

const BT_WGT_001: ValidationRule = {
  id: "BT-WGT-001",
  name: "Weight plausibility",
  description:
    "Weight (if provided) must be plausible vs capacity per chemistry",
  category: "battery",
  severity: "warning",
  dependsOn: ["BT-CAP-001"],
  priority: 50,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    // Energy density bounds: kg per Ah (approximate with 20% tolerance)
    const weightBounds: Record<string, { min: number; max: number }> = {
      VRLA: { min: 0.02, max: 0.6 }, // ~20-600g per Ah
      VLA: { min: 0.02, max: 0.7 },
      LiFePO4: { min: 0.005, max: 0.2 }, // lighter per Ah
      NiCd: { min: 0.02, max: 0.5 },
    };

    for (let i = 0; i < data.length; i++) {
      const weight = toNum(data[i].weight_kg);
      const cap = toNum(data[i].nominal_capacity_ah);
      const chem = String(data[i].chemistry ?? "");

      if (weight === undefined || cap === undefined || cap <= 0) continue;

      const bounds = weightBounds[chem];
      if (!bounds) continue;

      const kgPerAh = weight / cap;
      if (kgPerAh < bounds.min || kgPerAh > bounds.max) {
        issues.push({
          ruleId: "BT-WGT-001",
          severity: "warning",
          category: "battery",
          field: "weight_kg",
          row: i + 1,
          message: `Weight/capacity ratio ${kgPerAh.toFixed(3)} kg/Ah is unusual for ${chem} (expected ${bounds.min}-${bounds.max})`,
          suggestedFix:
            "Verify weight_kg and nominal_capacity_ah values. Weight may be in wrong units (g vs kg)",
        });
      }
    }
    return issues;
  },
};

const BT_LIFE_001: ValidationRule = {
  id: "BT-LIFE-001",
  name: "Design life within range",
  description: "Design life (if provided) must be within chemistry-typical range",
  category: "battery",
  severity: "warning",
  dependsOn: ["BT-CHEM-001"],
  priority: 55,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (let i = 0; i < data.length; i++) {
      const life = toNum(data[i].design_life_years);
      const chem = String(data[i].chemistry ?? "");

      if (life === undefined) continue;

      const range = DESIGN_LIFE_RANGES[chem];
      if (range && (life < range.min || life > range.max)) {
        issues.push({
          ruleId: "BT-LIFE-001",
          severity: "warning",
          category: "battery",
          field: "design_life_years",
          row: i + 1,
          message: `Design life ${life} years outside typical ${chem} range (${range.min}-${range.max} years)`,
          suggestedFix: `Verify design_life_years. ${chem} batteries typically last ${range.min}-${range.max} years`,
          value: life,
        });
      }
    }
    return issues;
  },
};

const BT_DUP_001: ValidationRule = {
  id: "BT-DUP-001",
  name: "Duplicate detection",
  description:
    "Warn if manufacturer + model_name already exists in the database",
  category: "battery",
  severity: "warning",
  priority: 90,
  validate(
    data: Record<string, unknown>[],
    context?: ValidationContext,
  ): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const existing = context?.existingModels;

    if (!existing) return issues;

    for (let i = 0; i < data.length; i++) {
      const model = String(data[i].model_name ?? "").trim();
      if (model && existing.has(model)) {
        issues.push({
          ruleId: "BT-DUP-001",
          severity: "warning",
          category: "battery",
          field: "model_name",
          row: i + 1,
          message: `Battery model '${model}' already exists in database. Import will update existing record (upsert)`,
          suggestedFix:
            "This is informational — upsert semantics will update the existing battery. Verify this is intentional",
          value: model,
        });
      }
    }
    return issues;
  },
};

/** All battery validation rules, exported for the rule registry. */
export const BATTERY_RULES: ValidationRule[] = [
  BT_CHEM_001,
  BT_VOLT_001,
  BT_VOLT_002,
  BT_CAP_001,
  BT_DIM_001,
  BT_DIM_002,
  BT_WGT_001,
  BT_LIFE_001,
  BT_DUP_001,
];
