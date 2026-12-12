/**
 * Import-specific validation orchestrator (EBATT-033).
 * Bridges the validation engine with the CSV import pipeline.
 * Runs appropriate rule sets based on import type.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ValidationResult, ValidationContext, ValidationCategory } from "./types";
import { validateData } from "./engine";
import { getRulesForCategories } from "./rules";

/**
 * Validate parsed import data before D1 writes.
 * Runs battery or discharge rate rules based on import type,
 * plus always runs import-level rules.
 *
 * @param data - Parsed CSV rows as key-value objects
 * @param importType - "batteries" or "discharge_rates"
 * @param db - Optional D1 database for reference lookups
 * @returns Validation result with per-rule details
 */
export async function validateImportData(
  data: Record<string, unknown>[],
  importType: "batteries" | "discharge_rates",
  db?: D1Database,
): Promise<ValidationResult> {
  const categories: ValidationCategory[] = ["import"];

  if (importType === "batteries") {
    categories.push("battery");
  } else {
    categories.push("discharge_rate");
  }

  const rules = getRulesForCategories(categories);
  const context = await buildValidationContext(importType, db);

  return validateData(data, rules, context);
}

/**
 * Build validation context with reference data from D1.
 * Fetches existing model names and manufacturer names for
 * duplicate detection and standardization checks.
 */
async function buildValidationContext(
  importType: "batteries" | "discharge_rates",
  db?: D1Database,
): Promise<ValidationContext> {
  const context: ValidationContext = {};

  if (!db) return context;

  try {
    // Fetch existing battery model names for duplicate/reference checks
    const modelsResult = await db
      .prepare("SELECT model_name FROM batteries")
      .all<{ model_name: string }>();

    if (modelsResult.results) {
      context.existingModels = new Set(
        modelsResult.results.map((r) => r.model_name),
      );
    }

    // Fetch manufacturer names for standardization checks (battery imports only)
    if (importType === "batteries") {
      const mfgResult = await db
        .prepare("SELECT name FROM manufacturers")
        .all<{ name: string }>();

      if (mfgResult.results) {
        context.existingManufacturers = mfgResult.results.map((r) => r.name);
      }
    }
  } catch {
    // Graceful degradation: D1-dependent rules will skip
  }

  return context;
}
