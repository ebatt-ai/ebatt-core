/**
 * Tests for the validation rule engine (EBATT-033 Phase 1).
 */
import { describe, it, expect } from "vitest";
import { validateData, resolveRuleOrder } from "@/lib/validation/engine";
import type { ValidationRule, ValidationIssue } from "@/lib/validation/types";

function makeRule(overrides: Partial<ValidationRule> & { id: string }): ValidationRule {
  return {
    name: overrides.id,
    description: `Test rule ${overrides.id}`,
    category: "battery",
    severity: "error",
    validate: () => [],
    ...overrides,
  };
}

describe("resolveRuleOrder", () => {
  it("should return rules sorted by priority", () => {
    const rules = [
      makeRule({ id: "C", priority: 30 }),
      makeRule({ id: "A", priority: 10 }),
      makeRule({ id: "B", priority: 20 }),
    ];

    const ordered = resolveRuleOrder(rules);
    expect(ordered.map((r) => r.id)).toEqual(["A", "B", "C"]);
  });

  it("should respect dependency ordering", () => {
    const rules = [
      makeRule({ id: "child", dependsOn: ["parent"], priority: 1 }),
      makeRule({ id: "parent", priority: 100 }),
    ];

    const ordered = resolveRuleOrder(rules);
    expect(ordered.map((r) => r.id)).toEqual(["parent", "child"]);
  });

  it("should handle multi-level dependencies", () => {
    const rules = [
      makeRule({ id: "grandchild", dependsOn: ["child"] }),
      makeRule({ id: "child", dependsOn: ["parent"] }),
      makeRule({ id: "parent" }),
    ];

    const ordered = resolveRuleOrder(rules);
    const parentIdx = ordered.findIndex((r) => r.id === "parent");
    const childIdx = ordered.findIndex((r) => r.id === "child");
    const grandchildIdx = ordered.findIndex((r) => r.id === "grandchild");

    expect(parentIdx).toBeLessThan(childIdx);
    expect(childIdx).toBeLessThan(grandchildIdx);
  });

  it("should throw on circular dependencies", () => {
    const rules = [
      makeRule({ id: "A", dependsOn: ["B"] }),
      makeRule({ id: "B", dependsOn: ["A"] }),
    ];

    expect(() => resolveRuleOrder(rules)).toThrow("Circular dependency");
  });

  it("should handle rules with missing dependencies gracefully", () => {
    const rules = [
      makeRule({ id: "child", dependsOn: ["nonexistent"] }),
    ];

    const ordered = resolveRuleOrder(rules);
    expect(ordered).toHaveLength(1);
    expect(ordered[0].id).toBe("child");
  });

  it("should handle empty rule set", () => {
    expect(resolveRuleOrder([])).toEqual([]);
  });
});

describe("validateData", () => {
  it("should return valid=true when all rules pass", async () => {
    const rules = [
      makeRule({ id: "R1", validate: () => [] }),
      makeRule({ id: "R2", validate: () => [] }),
    ];

    const result = await validateData([{}], rules);

    expect(result.valid).toBe(true);
    expect(result.totalRules).toBe(2);
    expect(result.passed).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.issues).toHaveLength(0);
  });

  it("should return valid=false when a rule returns error issues", async () => {
    const rules = [
      makeRule({
        id: "R1",
        validate: (): ValidationIssue[] => [
          {
            ruleId: "R1",
            severity: "error",
            category: "battery",
            message: "Test error",
          },
        ],
      }),
    ];

    const result = await validateData([{}], rules);

    expect(result.valid).toBe(false);
    expect(result.failed).toBe(1);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].message).toBe("Test error");
  });

  it("should return valid=true when only warnings exist", async () => {
    const rules = [
      makeRule({
        id: "R1",
        validate: (): ValidationIssue[] => [
          {
            ruleId: "R1",
            severity: "warning",
            category: "battery",
            message: "Test warning",
          },
        ],
      }),
    ];

    const result = await validateData([{}], rules);

    expect(result.valid).toBe(true);
    expect(result.warnings).toBe(1);
    expect(result.issues).toHaveLength(1);
  });

  it("should skip rules whose dependencies failed", async () => {
    const rules = [
      makeRule({
        id: "parent",
        validate: (): ValidationIssue[] => [
          {
            ruleId: "parent",
            severity: "error",
            category: "battery",
            message: "Parent failed",
          },
        ],
      }),
      makeRule({
        id: "child",
        dependsOn: ["parent"],
        validate: (): ValidationIssue[] => [
          {
            ruleId: "child",
            severity: "error",
            category: "battery",
            message: "Should not run",
          },
        ],
      }),
    ];

    const result = await validateData([{}], rules);

    const childResult = result.ruleResults.find((r) => r.ruleId === "child");
    expect(childResult?.skipped).toBe(true);
    expect(childResult?.skipReason).toContain("parent");
  });

  it("should handle rule execution errors gracefully", async () => {
    const rules = [
      makeRule({
        id: "crasher",
        validate: () => {
          throw new Error("Rule crashed");
        },
      }),
    ];

    const result = await validateData([{}], rules);

    expect(result.valid).toBe(false);
    expect(result.ruleResults[0].passed).toBe(false);
    expect(result.issues[0].message).toContain("Rule crashed");
  });

  it("should handle async rules", async () => {
    const rules = [
      makeRule({
        id: "async-rule",
        validate: async (): Promise<ValidationIssue[]> => {
          await new Promise((r) => setTimeout(r, 5));
          return [
            {
              ruleId: "async-rule",
              severity: "warning",
              category: "battery",
              message: "Async warning",
            },
          ];
        },
      }),
    ];

    const result = await validateData([{}], rules);

    expect(result.warnings).toBe(1);
    expect(result.ruleResults[0].executionTimeMs).toBeGreaterThan(0);
  });

  it("should return empty result for no rules", async () => {
    const result = await validateData([{}], []);

    expect(result.valid).toBe(true);
    expect(result.totalRules).toBe(0);
    expect(result.executionTimeMs).toBe(0);
  });

  it("should track execution time", async () => {
    const rules = [
      makeRule({
        id: "R1",
        validate: () => {
          // Simulate some work
          let sum = 0;
          for (let i = 0; i < 10000; i++) sum += i;
          void sum;
          return [];
        },
      }),
    ];

    const result = await validateData([{}], rules);

    expect(result.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(result.ruleResults[0].executionTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("should pass context to rules", async () => {
    const rules = [
      makeRule({
        id: "ctx-rule",
        validate: (_data, ctx) => {
          if (ctx?.existingModels?.has("TestModel")) {
            return [
              {
                ruleId: "ctx-rule",
                severity: "info",
                category: "battery",
                message: "Found in context",
              },
            ];
          }
          return [];
        },
      }),
    ];

    const result = await validateData([{}], rules, {
      existingModels: new Set(["TestModel"]),
    });

    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].message).toBe("Found in context");
  });

  it("should handle critical severity", async () => {
    const rules = [
      makeRule({
        id: "R1",
        validate: (): ValidationIssue[] => [
          {
            ruleId: "R1",
            severity: "critical",
            category: "battery",
            message: "Critical issue",
          },
        ],
      }),
    ];

    const result = await validateData([{}], rules);
    expect(result.valid).toBe(false);
  });
});
