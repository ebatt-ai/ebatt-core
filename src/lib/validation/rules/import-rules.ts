/**
 * Import pipeline validation rules (EBATT-033).
 * 5 rules covering CSV structure, encoding, and format validation.
 */
import type { ValidationRule, ValidationIssue } from "../types";

/** Maximum rows per import. */
const MAX_IMPORT_ROWS = 10000;

/** Required headers for battery imports. */
const REQUIRED_BATTERY_HEADERS = [
  "manufacturer",
  "model_name",
  "chemistry",
  "nominal_voltage",
  "cell_count",
  "nominal_capacity_ah",
  "length_mm",
  "width_mm",
  "height_mm",
];

/** Required headers for discharge rate imports. */
const REQUIRED_DISCHARGE_HEADERS = [
  "model_name",
  "end_voltage_vpc",
  "duration_minutes",
  "amps",
];

// --- Rules ---

const IM_HDR_001: ValidationRule = {
  id: "IM-HDR-001",
  name: "Required headers present",
  description: "All required CSV headers must be present",
  category: "import",
  severity: "critical",
  priority: 1,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    if (data.length === 0) return issues;

    const headers = Object.keys(data[0]);

    // Determine import type from headers — count matches to disambiguate
    const batteryMatchCount = REQUIRED_BATTERY_HEADERS.filter((h) =>
      headers.includes(h),
    ).length;
    const dischargeMatchCount = REQUIRED_DISCHARGE_HEADERS.filter((h) =>
      headers.includes(h),
    ).length;

    // Use match ratio to decide type (discharge-specific headers like end_voltage_vpc disambiguate)
    const batteryRatio = batteryMatchCount / REQUIRED_BATTERY_HEADERS.length;
    const dischargeRatio = dischargeMatchCount / REQUIRED_DISCHARGE_HEADERS.length;
    const hasBatteryHeaders = batteryRatio > 0 && batteryRatio >= dischargeRatio;
    const hasDischargeHeaders = dischargeRatio > 0 && !hasBatteryHeaders;

    if (hasBatteryHeaders) {
      const missing = REQUIRED_BATTERY_HEADERS.filter(
        (h) => !headers.includes(h),
      );
      if (missing.length > 0) {
        issues.push({
          ruleId: "IM-HDR-001",
          severity: "critical",
          category: "import",
          message: `Missing required battery headers: ${missing.join(", ")}`,
          suggestedFix: `Add the following columns to your CSV: ${missing.join(", ")}`,
        });
      }
    } else if (hasDischargeHeaders) {
      const missing = REQUIRED_DISCHARGE_HEADERS.filter(
        (h) => !headers.includes(h),
      );
      if (missing.length > 0) {
        issues.push({
          ruleId: "IM-HDR-001",
          severity: "critical",
          category: "import",
          message: `Missing required discharge rate headers: ${missing.join(", ")}`,
          suggestedFix: `Add the following columns to your CSV: ${missing.join(", ")}`,
        });
      }
    } else {
      issues.push({
        ruleId: "IM-HDR-001",
        severity: "critical",
        category: "import",
        message:
          "CSV headers do not match any recognized import format (batteries or discharge_rates)",
        suggestedFix:
          "Ensure your CSV has headers for either battery data or discharge rate data",
      });
    }

    return issues;
  },
};

const IM_ROW_001: ValidationRule = {
  id: "IM-ROW-001",
  name: "Row count within limits",
  description: `Row count must be between 1 and ${MAX_IMPORT_ROWS}`,
  category: "import",
  severity: "error",
  priority: 2,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    if (data.length === 0) {
      issues.push({
        ruleId: "IM-ROW-001",
        severity: "error",
        category: "import",
        message: "CSV contains no data rows",
        suggestedFix: "Add at least one data row after the header row",
      });
    } else if (data.length > MAX_IMPORT_ROWS) {
      issues.push({
        ruleId: "IM-ROW-001",
        severity: "error",
        category: "import",
        message: `CSV contains ${data.length} rows, exceeding maximum of ${MAX_IMPORT_ROWS}`,
        suggestedFix: `Split your CSV into batches of ${MAX_IMPORT_ROWS} rows or fewer`,
        value: data.length,
      });
    }

    return issues;
  },
};

const IM_ENC_001: ValidationRule = {
  id: "IM-ENC-001",
  name: "Valid UTF-8 encoding",
  description: "Data should not contain invalid byte sequences or control characters",
  category: "import",
  severity: "warning",
  priority: 3,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    // Check for replacement character (indicates encoding issues)
    const REPLACEMENT_CHAR = "\uFFFD";

    for (let i = 0; i < data.length; i++) {
      for (const [field, value] of Object.entries(data[i])) {
        const str = String(value ?? "");
        if (str.includes(REPLACEMENT_CHAR)) {
          issues.push({
            ruleId: "IM-ENC-001",
            severity: "warning",
            category: "import",
            field,
            row: i + 1,
            message: `Field '${field}' contains replacement character (U+FFFD), indicating encoding issues`,
            suggestedFix:
              "Save your CSV as UTF-8 encoding. Avoid copy-pasting from PDFs or Word documents",
          });
        }
      }
    }
    return issues;
  },
};

const IM_FMT_001: ValidationRule = {
  id: "IM-FMT-001",
  name: "Numeric fields are valid numbers",
  description:
    "Numeric fields must parse as numbers (catches N/A, #REF!, etc.)",
  category: "import",
  severity: "error",
  priority: 5,
  validate(data): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const numericFields = [
      "nominal_voltage",
      "cell_count",
      "nominal_capacity_ah",
      "weight_kg",
      "length_mm",
      "width_mm",
      "height_mm",
      "design_life_years",
      "end_voltage_vpc",
      "duration_minutes",
      "amps",
    ];

    for (let i = 0; i < data.length; i++) {
      for (const field of numericFields) {
        const val = data[i][field];
        if (val === undefined || val === null || val === "") continue;

        const str = String(val);
        if (Number.isNaN(Number(str))) {
          issues.push({
            ruleId: "IM-FMT-001",
            severity: "error",
            category: "import",
            field,
            row: i + 1,
            message: `Field '${field}' value '${str}' is not a valid number`,
            suggestedFix: `Replace '${str}' with a numeric value or leave empty if optional`,
            value: str,
          });
        }
      }
    }
    return issues;
  },
};

const IM_MFG_001: ValidationRule = {
  id: "IM-MFG-001",
  name: "Manufacturer name standardization",
  description:
    "Warn if similar manufacturer name exists with different casing/spelling",
  category: "import",
  severity: "info",
  priority: 80,
  validate(
    data: Record<string, unknown>[],
    context?,
  ): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const existing = context?.existingManufacturers;
    if (!existing || existing.length === 0) return issues;

    const normalizedExisting = existing.map((m) => ({
      original: m,
      lower: m.toLowerCase().trim(),
    }));
    const seen = new Set<string>();

    for (let i = 0; i < data.length; i++) {
      const mfg = String(data[i].manufacturer ?? "").trim();
      if (!mfg || seen.has(mfg)) continue;
      seen.add(mfg);

      const mfgLower = mfg.toLowerCase();
      for (const ex of normalizedExisting) {
        if (ex.lower === mfgLower && ex.original !== mfg) {
          issues.push({
            ruleId: "IM-MFG-001",
            severity: "info",
            category: "import",
            field: "manufacturer",
            row: i + 1,
            message: `Manufacturer '${mfg}' is similar to existing '${ex.original}' (case difference). This will create a new manufacturer entry`,
            suggestedFix: `Use '${ex.original}' for consistency with existing data`,
            value: mfg,
          });
          break;
        }
      }
    }
    return issues;
  },
};

/** All import pipeline validation rules. */
export const IMPORT_RULES: ValidationRule[] = [
  IM_HDR_001,
  IM_ROW_001,
  IM_ENC_001,
  IM_FMT_001,
  IM_MFG_001,
];
