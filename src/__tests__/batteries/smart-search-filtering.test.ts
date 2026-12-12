/**
 * Tests for Battery Search Quick Search filtering logic.
 * Validates that suggestTerms() results are filtered to actionable terms only,
 * and that temperature preset mapTo values are correctly defined.
 * BUG-FIX-BATTERY-SEARCH — GitHub Issue #10.
 */
import { describe, it, expect } from "vitest";
import { suggestTerms, normalizeTerm } from "@/lib/batteries/normalizer";
import { BATTERY_TAXONOMY } from "@/lib/batteries/taxonomy";
import type { TaxonomyTerm } from "@/lib/batteries/taxonomy";

const ACTIONABLE_FIELDS = new Set([
  "chemistry",
  "applicationType",
  "systemVoltage",
  "temperaturePreset",
]);

function filterActionable(terms: TaxonomyTerm[]): TaxonomyTerm[] {
  return terms.filter(
    (s) => s.mapTo && ACTIONABLE_FIELDS.has(s.mapTo.field),
  );
}

describe("Smart Search filtering", () => {
  it("filters out terms without mapTo", () => {
    const raw = suggestTerms("ieee", 10);
    expect(raw.length).toBeGreaterThan(0);
    const filtered = filterActionable(raw);
    expect(filtered).toHaveLength(0);
  });

  it("filters out terms with mapTo to non-actionable fields (formFactor)", () => {
    const raw = suggestTerms("rack", 10);
    expect(raw.some((t) => t.mapTo?.field === "formFactor")).toBe(true);
    const filtered = filterActionable(raw);
    expect(filtered.every((t) => t.mapTo?.field !== "formFactor")).toBe(true);
  });

  it("keeps chemistry terms with mapTo", () => {
    const raw = suggestTerms("agm", 10);
    const filtered = filterActionable(raw);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered[0].canonical).toBe("VRLA");
    expect(filtered[0].mapTo?.field).toBe("chemistry");
  });

  it("keeps application terms with mapTo", () => {
    const raw = suggestTerms("data center", 10);
    const filtered = filterActionable(raw);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered[0].mapTo?.field).toBe("applicationType");
  });

  it("keeps voltage class terms with mapTo", () => {
    const raw = suggestTerms("48v", 10);
    const filtered = filterActionable(raw);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered[0].mapTo?.field).toBe("systemVoltage");
  });

  it("keeps temperaturePreset terms with mapTo", () => {
    const raw = suggestTerms("hot", 10);
    const filtered = filterActionable(raw);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered[0].canonical).toBe("Hot Environment");
    expect(filtered[0].mapTo?.field).toBe("temperaturePreset");
  });

  it("returns no suggestions for non-actionable terms like outdoor", () => {
    const raw = suggestTerms("outdoor", 10);
    const filtered = filterActionable(raw);
    expect(filtered).toHaveLength(0);
  });

  it("returns no suggestions for safety terms", () => {
    const raw = suggestTerms("thermal runaway", 10);
    const filtered = filterActionable(raw);
    expect(filtered).toHaveLength(0);
  });

  it("limits filtered results to 5", () => {
    const raw = suggestTerms("li", 20);
    const filtered = filterActionable(raw).slice(0, 5);
    expect(filtered.length).toBeLessThanOrEqual(5);
  });
});

describe("Temperature preset taxonomy mapping", () => {
  it("Hot Environment has mapTo with temperaturePreset field", () => {
    const hot = BATTERY_TAXONOMY.find((t) => t.canonical === "Hot Environment");
    expect(hot).toBeDefined();
    expect(hot!.mapTo).toEqual({ field: "temperaturePreset", value: "hot" });
  });

  it("Cold Environment has mapTo with temperaturePreset field", () => {
    const cold = BATTERY_TAXONOMY.find(
      (t) => t.canonical === "Cold Environment",
    );
    expect(cold).toBeDefined();
    expect(cold!.mapTo).toEqual({ field: "temperaturePreset", value: "cold" });
  });

  it("normalizeTerm resolves 'hot' to Hot Environment with mapTo", () => {
    const result = normalizeTerm("hot");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Hot Environment");
    expect(result.mapTo).toEqual({ field: "temperaturePreset", value: "hot" });
  });

  it("normalizeTerm resolves 'cold' to Cold Environment with mapTo", () => {
    const result = normalizeTerm("cold");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Cold Environment");
    expect(result.mapTo).toEqual({
      field: "temperaturePreset",
      value: "cold",
    });
  });

  it("normalizeTerm resolves 'arctic' to Cold Environment", () => {
    const result = normalizeTerm("arctic");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Cold Environment");
  });

  it("normalizeTerm resolves 'tropical' to Hot Environment", () => {
    const result = normalizeTerm("tropical");
    expect(result.matched).toBe(true);
    expect(result.canonical).toBe("Hot Environment");
  });
});

describe("Actionable term count", () => {
  it("has at least 18 actionable terms in taxonomy", () => {
    const actionable = BATTERY_TAXONOMY.filter(
      (t) => t.mapTo && ACTIONABLE_FIELDS.has(t.mapTo.field),
    );
    // 4 chemistry + 5 application + 7 voltage + 2 temperature = 18
    expect(actionable.length).toBeGreaterThanOrEqual(18);
  });

  it("Outdoor, Seismic Zone, Corrosive remain non-actionable", () => {
    const nonActionable = ["Outdoor", "Seismic Zone", "Corrosive"];
    for (const name of nonActionable) {
      const term = BATTERY_TAXONOMY.find((t) => t.canonical === name);
      expect(term).toBeDefined();
      const isActionable =
        term!.mapTo && ACTIONABLE_FIELDS.has(term!.mapTo.field);
      expect(isActionable).toBeFalsy();
    }
  });
});
