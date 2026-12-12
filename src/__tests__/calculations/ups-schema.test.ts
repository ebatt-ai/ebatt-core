/**
 * EBATT-943 Sprint 1: the UPS-1 request contract (SPEC §5 Sprint 1 cases 1–7).
 *
 * `z.infer` yields the OUTPUT type: `temperature` is required after the default
 * is applied, and `designMargin` / `endOfLifeFraction` stay optional. The S5
 * route must pass `validation.data`, never a raw body. Zod 4.6.6: `.default()`
 * then `.describe()` is the proven order (schemas.ts:81); do not reorder.
 */
import { describe, expect, it } from "vitest";
import { upsSizingInputSchema } from "@/lib/calculations/shared/ups-schema";

const base = { batteryId: 1, loadKw: 6, durationMinutes: 120, endVoltageV: 46 };

function issuePaths(body: unknown): string[] {
  const result = upsSizingInputSchema.safeParse(body);
  expect(result.success).toBe(false);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("UPS-1 request schema (EBATT-943 Sprint 1)", () => {
  it("1. accepts the base duty and defaults temperature to 25", () => {
    const parsed = upsSizingInputSchema.parse(base);
    expect(parsed.temperature).toBe(25);
    expect(parsed.designMargin).toBeUndefined();
    expect(parsed.endOfLifeFraction).toBeUndefined();
  });

  it("2. requires a positive integer batteryId", () => {
    expect(issuePaths({ loadKw: 6, durationMinutes: 120, endVoltageV: 46 })).toContain(
      "batteryId",
    );
    expect(issuePaths({ ...base, batteryId: 0 })).toContain("batteryId");
    expect(issuePaths({ ...base, batteryId: 1.5 })).toContain("batteryId");
  });

  it("3. refuses a zero or negative loadKw", () => {
    expect(issuePaths({ ...base, loadKw: 0 })).toContain("loadKw");
    expect(issuePaths({ ...base, loadKw: -1 })).toContain("loadKw");
  });

  it("4. refuses a zero durationMinutes", () => {
    expect(issuePaths({ ...base, durationMinutes: 0 })).toContain("durationMinutes");
  });

  it("5. refuses a zero endVoltageV", () => {
    expect(issuePaths({ ...base, endVoltageV: 0 })).toContain("endVoltageV");
  });

  it("6. bounds designMargin to 1.0–2.0", () => {
    expect(issuePaths({ ...base, designMargin: 0.99 })).toContain("designMargin");
    expect(upsSizingInputSchema.safeParse({ ...base, designMargin: 1.0 }).success).toBe(true);
    expect(upsSizingInputSchema.safeParse({ ...base, designMargin: 2.0 }).success).toBe(true);
  });

  it("7. bounds endOfLifeFraction to (0, 1]", () => {
    expect(issuePaths({ ...base, endOfLifeFraction: 0 })).toContain("endOfLifeFraction");
    expect(issuePaths({ ...base, endOfLifeFraction: 1.01 })).toContain("endOfLifeFraction");
    expect(upsSizingInputSchema.safeParse({ ...base, endOfLifeFraction: 0.8 }).success).toBe(
      true,
    );
  });
});
