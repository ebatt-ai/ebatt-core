/**
 * EBATT-709 Sprint 1, spec case 9: the saved DCSC record line applies OD-37 at read time.
 * Every clock here is a literal (A8): no test reads the real clock.
 */
import { describe, expect, it } from "vitest";
import { dcSystemLine, readDcSystem } from "@/lib/ai/project-record-dc-system";

const NOW = new Date("2026-11-14T00:00:00Z");

function pick(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    system: { vendorDescription: "Eltek Flatpack2 48V" },
    genericSystemId: "48V.100A.400Ah",
    publisherName: "eBatt.ai",
    dataVintage: "2019-2020",
    reviewStatus: "unreviewed",
    estimatedLandedCost: 12345.4,
    landedCostCurrency: "USD",
    ...overrides,
  };
}

describe("readDcSystem (EBATT-709 case 9)", () => {
  it("should withhold an aged stored price but keep its vintage and review status", () => {
    const held = readDcSystem({ cheapest: pick() }, NOW);
    expect(held?.cheapest).toEqual({
      vendorDescription: "Eltek Flatpack2 48V",
      genericSystemId: "48V.100A.400Ah",
      publisherName: "eBatt.ai",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      estimatedLandedCost: null,
      landedCostCurrency: null,
    });
    const line = dcSystemLine(held!);
    expect(line).toContain("data vintage 2019-2020");
    expect(line).toContain("review unreviewed");
    expect(line).toMatch(/, review unreviewed, price on request$/);
    expect(line).not.toContain("12,345");
    expect(line).not.toContain("indicative");
  });

  it("should hold an already-unpriced pick with the same withheld shape", () => {
    const held = readDcSystem(
      {
        cheapest: {
          system: { vendorDescription: "Eltek Flatpack2 48V" },
          genericSystemId: "48V.100A.400Ah",
          publisherName: "eBatt.ai",
          dataVintage: "2019-2020",
          reviewStatus: "unreviewed",
          priceOnRequest: true,
        },
      },
      NOW,
    );
    expect(held?.cheapest?.estimatedLandedCost).toBeNull();
    expect(held?.cheapest?.landedCostCurrency).toBeNull();
    expect(dcSystemLine(held!)).toMatch(/, review unreviewed, price on request$/);
  });

  it("should print the indicative price of a current-vintage pick", () => {
    const held = readDcSystem(
      {
        smallest: pick({
          system: { vendorDescription: "Eltek Compact 24V" },
          genericSystemId: "24V.50A.200Ah",
          publisherName: "Kereru Power",
          dataVintage: "2026",
          reviewStatus: "verified",
          estimatedLandedCost: 9000,
        }),
      },
      NOW,
    );
    expect(dcSystemLine(held!)).toBe(
      "smallest Eltek Compact 24V (24V.50A.200Ah), publisher Kereru Power, " +
        "data vintage 2026, review verified, indicative 9,000 USD",
    );
  });

  it("should withhold a stored pick with no dataVintage", () => {
    const { dataVintage: _v, ...rest } = pick();
    const held = readDcSystem({ cheapest: rest }, NOW);
    expect(held?.cheapest?.estimatedLandedCost).toBeNull();
    expect(dcSystemLine(held!)).toMatch(/, price on request$/);
  });

  it("should return null for a non-snapshot value", () => {
    expect(readDcSystem(null, NOW)).toBeNull();
    expect(readDcSystem("x", NOW)).toBeNull();
  });
});
