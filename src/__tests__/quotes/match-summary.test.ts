/**
 * EBATT-773 Sprint 2: what Stage 1 matching applied, and the OD-4 summary line.
 *
 * Pins the four exact unranked strings of spec §4.3 and that the ranked text is unchanged.
 */
import { describe, expect, it } from "vitest";
import { buildMatchCriteriaFromQuote } from "@/lib/quotes/matching";
import { appliedCriteria, buildFiltersSummary, isRanked } from "@/lib/quotes/match-summary";

const HINT = "Add chemistry, voltage or capacity to rank vendors.";

describe("EBATT-773 match summary", () => {
  it("1: should report vendor type only and not ranked for a quote with every criterion column null", () => {
    const criteria = buildMatchCriteriaFromQuote({
      chemistry: null,
      systemVoltage: null,
      minCapacityAh: null,
      deliveryRegion: null,
      quantity: null,
      sourceType: "manual",
    });

    const applied = appliedCriteria(criteria);

    expect(applied).toEqual(["vendorType"]);
    expect(isRanked(applied)).toBe(false);
  });

  it("2: should return the vendor-type-only OD-4 line", () => {
    expect(buildFiltersSummary({ vendorTypes: ["battery", "both"] }, ["vendorType"])).toBe(
      "Matched on vendor type only. Add chemistry, voltage or capacity to rank vendors.",
    );
  });

  it("3: should return the vendor type + region, region-only and nothing-applied lines", () => {
    expect(
      buildFiltersSummary(
        { vendorTypes: ["battery"], deliveryRegion: "europe" },
        ["vendorType", "deliveryRegion"],
      ),
    ).toBe(`Matched on vendor type and delivery region only. ${HINT}`);
    expect(buildFiltersSummary({ deliveryRegion: "europe" }, ["deliveryRegion"])).toBe(
      `Matched on delivery region only. ${HINT}`,
    );
    expect(buildFiltersSummary({}, [])).toBe(`No matching criteria applied. ${HINT}`);
  });

  it("4: should keep the ranked text and count minCapacityAh 0 as applied", () => {
    const ranked = { chemistry: "VRLA", systemVoltage: 48 };
    expect(buildFiltersSummary(ranked, appliedCriteria(ranked))).toBe(
      "Filtered by: chemistry=VRLA, voltage=48V",
    );

    const zeroCapacity = appliedCriteria({ minCapacityAh: 0 });
    expect(zeroCapacity).toContain("minCapacityAh");
    expect(isRanked(zeroCapacity)).toBe(true);
  });
});
