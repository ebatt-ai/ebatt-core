/**
 * Validation rule engine types (EBATT-033).
 * Lean runtime interfaces derived from definitions.json aspirational types.
 * Pure TypeScript — no D1, no KV, no external dependencies.
 */

/** Severity levels for validation issues, ordered by impact. */
export type ValidationSeverity = "critical" | "error" | "warning" | "info";

/** Broad categories for organizing rules. */
export type ValidationCategory = "battery" | "discharge_rate" | "import";

/** A single validation issue found during rule execution. */
export interface ValidationIssue {
  ruleId: string;
  severity: ValidationSeverity;
  category: ValidationCategory;
  field?: string;
  row?: number;
  message: string;
  suggestedFix?: string;
  value?: string | number;
}

/** Result of executing a single validation rule. */
export interface ValidationRuleResult {
  ruleId: string;
  passed: boolean;
  issues: ValidationIssue[];
  executionTimeMs: number;
  skipped?: boolean;
  skipReason?: string;
}

/** Aggregated result of executing all validation rules. */
export interface ValidationResult {
  valid: boolean;
  totalRules: number;
  passed: number;
  failed: number;
  warnings: number;
  issues: ValidationIssue[];
  ruleResults: ValidationRuleResult[];
  executionTimeMs: number;
}

/** Context object passed to rules that need external data. */
export interface ValidationContext {
  /** Existing battery model names for duplicate detection. */
  existingModels?: Set<string>;
  /** Existing manufacturer names for standardization checks. */
  existingManufacturers?: string[];
  /** D1 database reference for rules needing live lookups. */
  db?: unknown;
}

/**
 * A validation rule definition.
 * Rules are pure functions that inspect data and return issues.
 */
export interface ValidationRule {
  /** Unique rule identifier (e.g. "BT-VOLT-001"). */
  id: string;
  /** Human-readable rule name. */
  name: string;
  /** What this rule checks. */
  description: string;
  /** Rule category for grouping. */
  category: ValidationCategory;
  /** Default severity when this rule finds issues. */
  severity: ValidationSeverity;
  /** Standards references (e.g. "IEEE 485", "IEC 62485"). */
  standards?: string[];
  /** Rule IDs that must pass before this rule runs. */
  dependsOn?: string[];
  /** Execution priority within same dependency level (lower = first). Default 100. */
  priority?: number;
  /**
   * Execute the rule against data.
   * Returns issues found (empty array = passed).
   */
  validate: (
    data: Record<string, unknown>[],
    context?: ValidationContext,
  ) => ValidationIssue[] | Promise<ValidationIssue[]>;
}
