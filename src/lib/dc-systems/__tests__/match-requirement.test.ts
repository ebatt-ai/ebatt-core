/**
 * EBATT-686 Sprint 1 cases 2–10: requirement derivation, current-pick projection,
 * market, the shared enclosure formatter (A4) and the studio revision key (A5).
 */
import { describe, expect, it } from "vitest";
import {
  deriveMatchRequirement,
  formatEnclosureMm,
  matchRevision,
  projectDesignPick,
  projectMarket,
  type MatchProjectSlice,
} from "@/lib/dc-systems/match-requirement";

const TOLERANCE = 1.25;

function makeSlice(overrides: Partial<MatchProjectSlice> = {}): MatchProjectSlice {
  return {
    dcSystemResult: null,
    ieee485Result: null,
    systemVoltageV: null,
    location: {
      country: null,
      region: null,
      lat: null,
      lng: null,
      altitudeM: null,
      seismicZone: null,
    },
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    dcOrigin: null,
    ...overrides,
  };
}

function makeSystem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 686099,
    batteryVoltage: 48,
    batteryCapacityAmpHours: 600,
    chargerAmps: 50,
    totalPrice: 12345,
    currencyType: "USD",
    chargerEnclosureHeightMm: 2000,
    chargerEnclosureWidthMm: 600,
    chargerEnclosureDepthMm: 600,
    batteryEnclosureHeightMm: 1400,
    batteryEnclosureWidthMm: 800,
    batteryEnclosureDepthMm: 700,
    ...overrides,
  };
}

function makePick(
  systemOverrides: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    system: makeSystem(systemOverrides),
    publisherName: "Kereru Power",
    publisherOrgId: "org_kereru",
    dataVintage: "2025",
    reviewStatus: "verified",
    ...extra,
  };
}

function makeDcSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    requirement: { optimumBatteryCapacityAh: 600, optimumChargerContinuousRatingA: 50 },
    input: { nominalBatteryVoltage: 48 },
    cheapest: null,
    smallest: null,
    savedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

const IEEE_RESULT = { requiredCellCapacity: 600 };

/** EBATT-729: written as a literal, never via noNeedBasis(), so the expectation does not
 *  depend on the code under test. */
const NO_BASIS = {
  ratingBasis: null,
  capacityComputedAtEndVoltage: null,
  anyPeriodAtEndVoltage: null,
} as const;

const IEEE_BASIS_RESULT = {
  requiredCellCapacity: 600,
  capacityRatingBasis: {
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: false,
  },
};

describe("deriveMatchRequirement", () => {
  it("should use the DCSC requirement and input voltage when the snapshot is valid", () => {
    const slice = makeSlice({ dcSystemResult: makeDcSnapshot() });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "dcsc",
      nominalBatteryVoltage: 48,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: 50,
      upperTolerance: 1.25,
      ...NO_BASIS,
    });
  });

  it("should take the voltage from the pick when an escalated snapshot has a null input", () => {
    const slice = makeSlice({
      dcSystemResult: makeDcSnapshot({ input: null, cheapest: null, smallest: makePick() }),
    });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "dcsc",
      nominalBatteryVoltage: 48,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: 50,
      upperTolerance: 1.25,
      ...NO_BASIS,
    });
  });

  // EBATT-709 case 6: an unpriced stored pick is a valid spine, so the DCSC requirement still wins.
  it("should keep the DCSC requirement when the stored pick carries no price", () => {
    const snapshot = makeDcSnapshot({
      cheapest: null,
      smallest: makePick({ totalPrice: undefined, currencyType: undefined }),
    });
    const slice = makeSlice({
      dcSystemResult: snapshot,
      ieee485Result: IEEE_RESULT,
      systemVoltageV: 48,
    });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "dcsc",
      nominalBatteryVoltage: 48,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: 50,
      upperTolerance: 1.25,
      ...NO_BASIS,
    });
  });

  it("should fall through when the DCSC requirement is not a positive number", () => {
    const stringAh = makeDcSnapshot({
      requirement: { optimumBatteryCapacityAh: "600", optimumChargerContinuousRatingA: 50 },
    });
    const zeroAh = makeDcSnapshot({
      requirement: { optimumBatteryCapacityAh: 0, optimumChargerContinuousRatingA: 50 },
    });
    for (const snapshot of [stringAh, zeroAh]) {
      expect(deriveMatchRequirement(makeSlice({ dcSystemResult: snapshot }), TOLERANCE)).toBeNull();
      const withIeee = makeSlice({
        dcSystemResult: snapshot,
        ieee485Result: IEEE_RESULT,
        systemVoltageV: 48,
      });
      expect(deriveMatchRequirement(withIeee, TOLERANCE)).toEqual({
        source: "ieee485",
        nominalBatteryVoltage: 48,
        optimumBatteryCapacityAh: 600,
        optimumChargerContinuousRatingA: null,
        upperTolerance: 1.25,
        ...NO_BASIS,
      });
    }
  });

  it("should use IEEE 485 with no charger rating and an unsnapped voltage when there is no DCSC", () => {
    const slice = makeSlice({ ieee485Result: IEEE_RESULT, systemVoltageV: 125 });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "ieee485",
      nominalBatteryVoltage: 125,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: null,
      upperTolerance: 1.25,
      ...NO_BASIS,
    });
  });

  it("should keep the DCSC requirement's basis null even when the project also has an IEEE 485 basis (case 10)", () => {
    const slice = makeSlice({
      dcSystemResult: makeDcSnapshot(),
      ieee485Result: IEEE_BASIS_RESULT,
      systemVoltageV: 48,
    });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "dcsc",
      nominalBatteryVoltage: 48,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: 50,
      upperTolerance: 1.25,
      ...NO_BASIS,
    });
  });

  it("should carry an IEEE 485 result's stated basis and its end-voltage flags (case 11)", () => {
    const slice = makeSlice({ ieee485Result: IEEE_BASIS_RESULT, systemVoltageV: 48 });
    expect(deriveMatchRequirement(slice, TOLERANCE)).toEqual({
      source: "ieee485",
      nominalBatteryVoltage: 48,
      optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: null,
      upperTolerance: 1.25,
      ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
      capacityComputedAtEndVoltage: false,
      anyPeriodAtEndVoltage: false,
    });
  });

  it("should return null when the project has no sizing", () => {
    expect(deriveMatchRequirement(makeSlice(), TOLERANCE)).toBeNull();
  });
});

describe("projectDesignPick", () => {
  it("should reduce the stored pick to id, price, enclosures, publisher and vintage", () => {
    const slice = makeSlice({ dcSystemResult: makeDcSnapshot({ cheapest: makePick() }) });
    expect(projectDesignPick(slice)).toEqual({
      systemId: 686099,
      price: { amount: 12345, currency: "USD" },
      chargerEnclosureMm: "2000 × 600 × 600 mm",
      batteryEnclosureMm: "1400 × 800 × 700 mm",
      publisherName: "Kereru Power",
      publisherOrgId: "org_kereru",
      dataVintage: "2025",
    });
  });

  it("should prefer cheapest over smallest", () => {
    const slice = makeSlice({
      dcSystemResult: makeDcSnapshot({
        cheapest: makePick({ id: 1 }),
        smallest: makePick({ id: 2 }),
      }),
    });
    expect(projectDesignPick(slice)?.systemId).toBe(1);
  });

  // EBATT-709 case 6: the price-on-request variant has no totalPrice/currencyType.
  it("should return a null price for a stored pick with no price at all", () => {
    const slice = makeSlice({
      dcSystemResult: makeDcSnapshot({
        smallest: makePick({ totalPrice: undefined, currencyType: undefined }),
      }),
    });
    const pick = projectDesignPick(slice);
    expect(pick?.price).toBeNull();
    expect(pick?.systemId).toBe(686099);
    expect(pick?.chargerEnclosureMm).toBe("2000 × 600 × 600 mm");
    expect(pick?.batteryEnclosureMm).toBe("1400 × 800 × 700 mm");
    expect(pick?.publisherOrgId).toBe("org_kereru");
  });

  it("should return a null price when the total is zero or the currency is empty", () => {
    const zero = makeSlice({ dcSystemResult: makeDcSnapshot({ cheapest: makePick({ totalPrice: 0 }) }) });
    const noCurrency = makeSlice({
      dcSystemResult: makeDcSnapshot({ cheapest: makePick({ currencyType: "" }) }),
    });
    expect(projectDesignPick(zero)?.price).toBeNull();
    expect(projectDesignPick(noCurrency)?.price).toBeNull();
  });

  it("should return null with no pick or no snapshot", () => {
    expect(projectDesignPick(makeSlice({ dcSystemResult: makeDcSnapshot() }))).toBeNull();
    expect(projectDesignPick(makeSlice())).toBeNull();
  });

  it("should normalise missing publisher and vintage fields to null", () => {
    const legacyPick = { system: makeSystem() };
    const slice = makeSlice({ dcSystemResult: makeDcSnapshot({ cheapest: legacyPick }) });
    const pick = projectDesignPick(slice);
    expect(pick?.publisherName).toBeNull();
    expect(pick?.publisherOrgId).toBeNull();
    expect(pick?.dataVintage).toBeNull();
  });

  it("should format a 0×0×0 battery enclosure as no cabinet while the charger keeps its dims", () => {
    const pick = makePick({
      batteryEnclosureHeightMm: 0,
      batteryEnclosureWidthMm: 0,
      batteryEnclosureDepthMm: 0,
    });
    const slice = makeSlice({ dcSystemResult: makeDcSnapshot({ cheapest: pick }) });
    const projected = projectDesignPick(slice);
    expect(projected?.batteryEnclosureMm).toBe("No battery cabinet");
    expect(projected?.chargerEnclosureMm).toBe("2000 × 600 × 600 mm");
  });
});

describe("projectMarket", () => {
  it("should return an upper-case ISO alpha-2 country and null otherwise", () => {
    const withCountry = (country: string | null): MatchProjectSlice =>
      makeSlice({ location: { ...makeSlice().location, country } });
    expect(projectMarket(withCountry("NZ"))).toBe("NZ");
    expect(projectMarket(withCountry("nz"))).toBeNull();
    expect(projectMarket(withCountry("NZL"))).toBeNull();
    expect(projectMarket(withCountry(null))).toBeNull();
  });
});

describe("formatEnclosureMm", () => {
  it("should render dims in mm and 0×0×0 as no battery cabinet", () => {
    expect(formatEnclosureMm(0, 0, 0)).toBe("No battery cabinet");
    expect(formatEnclosureMm(2000, 600, 600)).toBe("2000 × 600 × 600 mm");
  });
});

describe("matchRevision", () => {
  const base = makeSlice({
    dcSystemResult: makeDcSnapshot({ cheapest: makePick() }),
    ieee485Result: IEEE_RESULT,
    systemVoltageV: 48,
    location: { ...makeSlice().location, country: "NZ" },
    roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 },
    dcOrigin: { standardSystemId: 686001, version: 1 },
  });

  it("should ignore updatedAt and layout fields outside the six inputs", () => {
    const withNoise = {
      ...base,
      updatedAt: "2026-11-10T00:00:00Z",
      stage: "layout",
      cabinetPlacements: [{ id: "c1" }],
    } as MatchProjectSlice;
    const otherNoise = {
      ...base,
      updatedAt: "2026-11-11T00:00:00Z",
      stage: "design",
      cabinetPlacements: [],
    } as MatchProjectSlice;
    expect(matchRevision(withNoise)).toBe(matchRevision(base));
    expect(matchRevision(otherNoise)).toBe(matchRevision(base));
  });

  it("should change when any of the six inputs changes", () => {
    const variants: MatchProjectSlice[] = [
      { ...base, systemVoltageV: 125 },
      { ...base, roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 } },
      { ...base, location: { ...base.location, country: "AU" } },
      { ...base, dcSystemResult: makeDcSnapshot() },
      { ...base, ieee485Result: { requiredCellCapacity: 700 } },
      { ...base, dcOrigin: { standardSystemId: 686001, version: 2 } },
    ];
    const baseRevision = matchRevision(base);
    for (const variant of variants) {
      expect(matchRevision(variant)).not.toBe(baseRevision);
    }
  });
});
