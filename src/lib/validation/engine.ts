/**
 * Validation rule execution engine (EBATT-033).
 * Runs rules in dependency order with priority sorting,
 * error accumulation, and per-rule timing.
 * Pure function — no D1, no KV.
 */
import type {
  ValidationRule,
  ValidationResult,
  ValidationRuleResult,
  ValidationIssue,
  ValidationContext,
} from "./types";

const DEFAULT_RULE_TIMEOUT_MS = 5000;

/**
 * Topological sort of rules respecting dependsOn declarations.
 * Rules with no dependencies come first, ordered by priority within each level.
 * Throws if a circular dependency is detected.
 */
export function resolveRuleOrder(rules: ValidationRule[]): ValidationRule[] {
  const ruleMap = new Map<string, ValidationRule>();
  for (const rule of rules) {
    ruleMap.set(rule.id, rule);
  }

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const sorted: ValidationRule[] = [];

  function visit(rule: ValidationRule): void {
    if (visited.has(rule.id)) return;
    if (visiting.has(rule.id)) {
      throw new Error(`Circular dependency detected involving rule: ${rule.id}`);
    }

    visiting.add(rule.id);

    if (rule.dependsOn) {
      for (const depId of rule.dependsOn) {
        const dep = ruleMap.get(depId);
        if (dep) {
          visit(dep);
        }
        // Missing dependency is silently ignored — rule still runs
      }
    }

    visiting.delete(rule.id);
    visited.add(rule.id);
    sorted.push(rule);
  }

  // Sort input by priority before traversal for deterministic ordering
  const byPriority = [...rules].sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );

  for (const rule of byPriority) {
    visit(rule);
  }

  return sorted;
}

/**
 * Execute a single rule with timeout protection.
 * Returns a ValidationRuleResult regardless of success/failure.
 */
async function executeRule(
  rule: ValidationRule,
  data: Record<string, unknown>[],
  context: ValidationContext | undefined,
  failedRuleIds: Set<string>,
): Promise<ValidationRuleResult> {
  const start = performance.now();

  // Check if dependencies passed
  if (rule.dependsOn) {
    for (const depId of rule.dependsOn) {
      if (failedRuleIds.has(depId)) {
        return {
          ruleId: rule.id,
          passed: false,
          issues: [],
          executionTimeMs: 0,
          skipped: true,
          skipReason: `Dependency '${depId}' failed`,
        };
      }
    }
  }

  try {
    const result = rule.validate(data, context);

    let issues: ValidationIssue[];
    if (result instanceof Promise) {
      issues = await Promise.race([
        result,
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`Rule ${rule.id} timed out`)),
            DEFAULT_RULE_TIMEOUT_MS,
          ),
        ),
      ]);
    } else {
      issues = result;
    }

    const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;

    return {
      ruleId: rule.id,
      passed: issues.length === 0,
      issues,
      executionTimeMs,
    };
  } catch (err) {
    const executionTimeMs = Math.round((performance.now() - start) * 100) / 100;

    return {
      ruleId: rule.id,
      passed: false,
      issues: [
        {
          ruleId: rule.id,
          severity: "error",
          category: rule.category,
          message:
            err instanceof Error
              ? `Rule execution failed: ${err.message}`
              : "Rule execution failed: unknown error",
        },
      ],
      executionTimeMs,
    };
  }
}

/**
 * Run all validation rules against the given data.
 * Rules execute in dependency + priority order.
 * Returns aggregated results with per-rule timing.
 */
export async function validateData(
  data: Record<string, unknown>[],
  rules: ValidationRule[],
  context?: ValidationContext,
): Promise<ValidationResult> {
  const startTime = performance.now();

  if (rules.length === 0) {
    return {
      valid: true,
      totalRules: 0,
      passed: 0,
      failed: 0,
      warnings: 0,
      issues: [],
      ruleResults: [],
      executionTimeMs: 0,
    };
  }

  const orderedRules = resolveRuleOrder(rules);
  const failedRuleIds = new Set<string>();
  const ruleResults: ValidationRuleResult[] = [];
  const allIssues: ValidationIssue[] = [];

  for (const rule of orderedRules) {
    const result = await executeRule(rule, data, context, failedRuleIds);
    ruleResults.push(result);

    if (!result.passed && !result.skipped) {
      failedRuleIds.add(rule.id);
    }

    allIssues.push(...result.issues);
  }

  const passed = ruleResults.filter((r) => r.passed).length;
  const failed = ruleResults.filter((r) => !r.passed && !r.skipped).length;
  const warnings = allIssues.filter((i) => i.severity === "warning").length;
  const hasCriticalOrError = allIssues.some(
    (i) => i.severity === "critical" || i.severity === "error",
  );

  const executionTimeMs =
    Math.round((performance.now() - startTime) * 100) / 100;

  return {
    valid: !hasCriticalOrError,
    totalRules: rules.length,
    passed,
    failed,
    warnings,
    issues: allIssues,
    ruleResults,
    executionTimeMs,
  };
}
