/**
 * EBATT-729 Sprint 1 cases 1-8: the need's rating basis, the DV-3 comparison and the
 * presented basis label. Pure module, no D1, no mocks. Case 6 derives its expectation
 * through `roundRatingBasis`, never a hand-rounded literal.
 */
import { describe, expect, it } from "vitest";
import { CELL_SPECIFIC_FACTOR_NOTE_PREFIX } from "@/lib/calculations/shared/capacity-rating-basis";
import {
  compareRatingBasis,
  formatRatingBasis,
  needRatingBasis,
  noNeedBasis,
  RATING_BASIS_NOT_STATED,
} from "@/lib/dc-systems/basis-match";
import { BASIS_MATCHES } from "@/lib/dc-systems/match-types";
import { roundRatingBasis } from "@/lib/dc-systems/rating-basis";
import type { DcRatingBasis } from "@/lib/dc-systems/types";

const BASIS: DcRatingBasis = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };

function result(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    requiredCellCapacity: 600,
    capacityRatingBasis: {
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.8,
      endVoltageAppliedToCapacity: false,
    },
    ...overrides,
  };
}

describe("needRatingBasis (EBATT-729 Sprint 1)", () => {
  it("should state the rounded basis with both false flags when no period took the end voltage", () => {
    expect(needRatingBasis(result())).toEqual({
      ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
      capacityComputedAtEndVoltage: false,
      anyPeriodAtEndVoltage: false,
    });
  });

  it("should set both flags true when the capacity was computed at the end voltage", () => {
    const basisApplied = result({
      capacityRatingBasis: {
        rateHours: 8,
        refTempC: 25,
        endCellVoltage: 1.8,
        endVoltageAppliedToCapacity: true,
      },
    });
    expect(needRatingBasis(basisApplied)).toEqual({
      ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
      capacityComputedAtEndVoltage: true,
      anyPeriodAtEndVoltage: true,
    });
  });

  it("should mark some period at the end voltage from a datasheet provenance or a cell-specific note", () => {
    const provenance = result({ sizingProvenance: "datasheet-measured" });
    expect(needRatingBasis(provenance).anyPeriodAtEndVoltage).toBe(true);
    expect(needRatingBasis(provenance).capacityComputedAtEndVoltage).toBe(false);

    const note = result({
      complianceNotes: [`${CELL_SPECIFIC_FACTOR_NOTE_PREFIX} 1 of 3 periods`],
    });
    expect(needRatingBasis(note).anyPeriodAtEndVoltage).toBe(true);
    expect(needRatingBasis(note).capacityComputedAtEndVoltage).toBe(false);
  });

  it("should state no basis when the field is absent, null, malformed or has no end voltage", () => {
    const absent = { requiredCellCapacity: 600 };
    const malformed = result({
      capacityRatingBasis: {
        rateHours: "8",
        refTempC: 25,
        endCellVoltage: 1.8,
        endVoltageAppliedToCapacity: false,
      },
    });
    const noEndVoltage = result({
      capacityRatingBasis: {
        rateHours: 8,
        refTempC: 25,
        endCellVoltage: null,
        endVoltageAppliedToCapacity: false,
      },
    });

    for (const value of [absent, null, malformed, noEndVoltage]) {
      expect(needRatingBasis(value)).toEqual(noNeedBasis());
    }
    expect(needRatingBasis(absent)).toEqual({
      ratingBasis: null,
      capacityComputedAtEndVoltage: null,
      anyPeriodAtEndVoltage: null,
    });
  });
});

describe("compareRatingBasis (DV-3)", () => {
  it("should return same_basis when need and row round to the same three numbers", () => {
    expect(compareRatingBasis(BASIS, { ...BASIS })).toBe("same_basis");
    // 1.8004 rounds to 1.800 at the import's three decimals.
    expect(compareRatingBasis(BASIS, { rateHours: 8, endCellVoltage: 1.8004, refTempC: 25 })).toBe(
      "same_basis",
    );
  });

  it("should return different_basis when one of the three numbers differs", () => {
    const others: DcRatingBasis[] = [
      { rateHours: 8, endCellVoltage: 1.85, refTempC: 25 },
      { rateHours: 10, endCellVoltage: 1.8, refTempC: 25 },
      { rateHours: 8, endCellVoltage: 1.8, refTempC: 20 },
    ];
    for (const row of others) {
      expect(compareRatingBasis(BASIS, row)).toBe("different_basis");
    }
  });

  it("should return not_stated when either side states no basis", () => {
    expect(compareRatingBasis(null, BASIS)).toBe("not_stated");
    expect(compareRatingBasis(BASIS, null)).toBe("not_stated");
    expect(compareRatingBasis(null, null)).toBe("not_stated");
  });

  it("should compare the values roundRatingBasis returns on both sides at the rounding edge", () => {
    // Measured: 24.95 * 10 is 249.5, so the import's one-decimal round gives 25, not 24.9.
    // The expectation is derived (spec case 6's instruction), never a hand-rounded literal.
    const need: DcRatingBasis = { rateHours: 8, endCellVoltage: 1.8, refTempC: 24.95 };
    const row: DcRatingBasis = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };
    const n = roundRatingBasis(need);
    const r = roundRatingBasis(row);
    const expected =
      n.rateHours === r.rateHours && n.endCellVoltage === r.endCellVoltage && n.refTempC === r.refTempC
        ? "same_basis"
        : "different_basis";
    expect(expected).toBe("same_basis");
    expect(compareRatingBasis(need, row)).toBe(expected);

    // Unambiguous second pair: 24.94 rounds to 24.9, so it is a different basis.
    const below: DcRatingBasis = { rateHours: 8, endCellVoltage: 1.8, refTempC: 24.94 };
    const nb = roundRatingBasis(below);
    const expectedBelow =
      nb.rateHours === r.rateHours &&
      nb.endCellVoltage === r.endCellVoltage &&
      nb.refTempC === r.refTempC
        ? "same_basis"
        : "different_basis";
    expect(expectedBelow).toBe("different_basis");
    expect(compareRatingBasis(below, row)).toBe(expectedBelow);
  });
});

describe("formatRatingBasis", () => {
  it("should render the stored numbers as a rate, a per-cell voltage and a temperature", () => {
    expect(formatRatingBasis(BASIS)).toBe("8 h to 1.80 V per cell at 25 °C");
    expect(formatRatingBasis({ rateHours: 10, endCellVoltage: 1.825, refTempC: 20 })).toBe(
      "10 h to 1.825 V per cell at 20 °C",
    );
  });

  it("should return the not-stated label for null and undefined", () => {
    expect(formatRatingBasis(null)).toBe(RATING_BASIS_NOT_STATED);
    expect(formatRatingBasis(undefined)).toBe(RATING_BASIS_NOT_STATED);
    expect(RATING_BASIS_NOT_STATED).toBe("Rating basis not stated");
  });
});

describe("BASIS_MATCHES", () => {
  it("should hold exactly the three DV-3 literals in order", () => {
    expect(BASIS_MATCHES).toEqual(["same_basis", "different_basis", "not_stated"]);
  });
});
