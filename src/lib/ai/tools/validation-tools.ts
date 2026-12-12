/**
 * AI tool definitions for battery data validation (EBATT-033).
 * Factory pattern: createValidationTools(env) returns tool set with D1 via closure.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { validateData } from "@/lib/validation/engine";
import { getRulesForCategories } from "@/lib/validation/rules";
import type { ValidationContext, ValidationCategory } from "@/lib/validation/types";
import { getCached, generateCacheKey, CACHE_TTL } from "../cache";

export function createValidationTools(env: AIEnv) {
  return {
    validateBatteryData: tool({
      description:
        "Validate battery data against engineering rules. Checks voltage ranges, capacity plausibility, " +
        "dimension consistency, chemistry compatibility, discharge rate monotonicity, and more. " +
        "Use when a user asks to check battery specifications or verify data quality before import.",
      inputSchema: z.object({
        data: z
          .array(
            z.object({
              manufacturer: z.string().optional(),
              model_name: z.string().optional(),
              chemistry: z.string().optional(),
              nominal_voltage: z.number().optional(),
              cell_count: z.number().optional(),
              nominal_capacity_ah: z.number().optional(),
              weight_kg: z.number().optional(),
              length_mm: z.number().optional(),
              width_mm: z.number().optional(),
              height_mm: z.number().optional(),
              design_life_years: z.number().optional(),
              end_voltage_vpc: z.number().optional(),
              duration_minutes: z.number().optional(),
              amps: z.number().optional(),
            }),
          )
          .describe("Battery data rows to validate"),
        categories: z
          .array(z.enum(["battery", "discharge_rate"]))
          .optional()
          .describe("Rule categories to apply (default: both battery and discharge_rate)"),
      }),
      execute: async ({ data, categories }) => {
        try {
          const cacheKey = generateCacheKey("validateBattery", { data, categories });
          const kv = env.AI_CACHE ?? null;

          return await getCached(kv, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const ruleCategories: ValidationCategory[] = categories ?? [
              "battery",
              "discharge_rate",
            ];
            const rules = getRulesForCategories(ruleCategories);

            // Build context for D1-dependent rules
            const context: ValidationContext = {};
            try {
              const db = env.DB;
              if (db) {
                const modelsResult = await db
                  .prepare("SELECT model_name FROM batteries")
                  .all<{ model_name: string }>();
                if (modelsResult.results) {
                  context.existingModels = new Set(
                    modelsResult.results.map((r) => r.model_name),
                  );
                }
              }
            } catch {
              // Graceful degradation
            }

            const result = await validateData(
              data as Record<string, unknown>[],
              rules,
              context,
            );

            // Token-efficient summary
            return {
              valid: result.valid,
              summary: {
                totalRules: result.totalRules,
                passed: result.passed,
                failed: result.failed,
                warnings: result.warnings,
              },
              issues: result.issues.slice(0, 20).map((issue) => ({
                ruleId: issue.ruleId,
                severity: issue.severity,
                field: issue.field,
                row: issue.row,
                message: issue.message,
                suggestedFix: issue.suggestedFix,
              })),
              executionTimeMs: result.executionTimeMs,
              truncated: result.issues.length > 20,
            };
          });
        } catch (err) {
          return {
            error:
              err instanceof Error
                ? err.message
                : "Validation failed unexpectedly",
          };
        }
      },
    }),
  };
}
