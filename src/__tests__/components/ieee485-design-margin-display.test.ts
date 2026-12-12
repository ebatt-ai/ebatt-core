import { describe, test, expect } from "vitest";
import {
  marginFactorToPercent,
  INDUSTRY_FACTORS_DISPLAY,
} from "@/lib/calculations/shared/constants-public";

describe("marginFactorToPercent", () => {
  test("renders 15 (not 14.999999999999991) for the 1.15 Data Center preset factor", () => {
    expect(marginFactorToPercent(1.15)).toBe(15);
  });

  test("every industry preset margin converts to an integer percent", () => {
    for (const [key, profile] of Object.entries(INDUSTRY_FACTORS_DISPLAY)) {
      const pct = marginFactorToPercent(profile.additionalMargin);
      expect(Number.isInteger(pct), `${key}: ${profile.additionalMargin} → ${pct}`).toBe(true);
    }
  });

  test("preserves user-typed fractional percents to one decimal", () => {
    expect(marginFactorToPercent(1.125)).toBe(12.5);
  });
});
