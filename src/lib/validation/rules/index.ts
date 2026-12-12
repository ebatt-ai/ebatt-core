/**
 * Validation rule registry (EBATT-033).
 * Exports all rules by category and provides helper functions.
 */
import type { ValidationRule, ValidationCategory } from "../types";
import { BATTERY_RULES } from "./battery-rules";
import { DISCHARGE_RULES } from "./discharge-rules";
import { IMPORT_RULES } from "./import-rules";

/** All registered validation rules. */
const ALL_RULES: ValidationRule[] = [
  ...BATTERY_RULES,
  ...DISCHARGE_RULES,
  ...IMPORT_RULES,
];

/** Get rules filtered by category. */
export function getRulesForCategory(
  category: ValidationCategory,
): ValidationRule[] {
  return ALL_RULES.filter((r) => r.category === category);
}

/** Get all registered rules. */
export function getAllRules(): ValidationRule[] {
  return [...ALL_RULES];
}

/** Get rules by multiple categories. */
export function getRulesForCategories(
  categories: ValidationCategory[],
): ValidationRule[] {
  const set = new Set(categories);
  return ALL_RULES.filter((r) => set.has(r.category));
}

export { BATTERY_RULES, DISCHARGE_RULES, IMPORT_RULES };
