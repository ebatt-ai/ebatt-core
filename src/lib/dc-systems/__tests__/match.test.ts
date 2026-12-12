/**
 * match unit tests (EBATT-686 Sprint 2, plan cases 6–13 incl. A1). The engine filter, row
 * mapper and OD-37 price-age rule run for real over hand-built rows; the only mock is `server-only`.
 * Fixtures default to a fresh, non-custodian publisher row.
 */
import { describe, expect, it, vi } from "vitest";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import type { MatchDesignPick, MatchRequirement, StandardSystemMatch } from "../match-types";
import { mapDcSystemRowToCatalogInput, type DcSystemCandidateRow } from "../types";

vi.mock("server-only", () => ({}));

import { compareOnFit } from "../market-recommend";
import { matchStandardSystems, type MatchContext } from "../match";

function makeCandidateRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 1001,
    battery_voltage: 48,
    charger_amps: 50,
    battery_capacity_amp_hours: 600,
    charger_enclosure_height_mm: 1800,
    charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: 600,
    charger_enclosure_description: "Freestanding charger cubicle",
    battery_enclosure_height_mm: 1400,
    battery_enclosure_width_mm: 800,
    battery_enclosure_depth_mm: 700,
    battery_enclosure_description: "Two-tier battery cabinet",
    charger_input_supply: 415,
    charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 63,
    vendor_description: "Kereru Power",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.352100, 103.819800",
    total_price: 9000,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2025",
    created_at: "2026-07-09T00:00:00Z",
    publisher_org_id: "org_kereru",
    manufacturer_id: 15,
    system_code: null,
    version: 1,
    row_version: 1,
    status: "published",
    published_at: "2026-07-09T00:00:00Z",
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    capacity_rate_hours: 8,
    end_cell_voltage: 1.8,
    capacity_ref_temp_c: 25,
    market_countries: null,
    price_minor: 900000,
    publisher_name: "Kereru Power",
    brand_name: "Kereru Power",
    ...overrides,
  };
}

function requirement(overrides: Partial<MatchRequirement> = {}): MatchRequirement {
  return {
    source: "dcsc",
    nominalBatteryVoltage: 48,
    optimumBatteryCapacityAh: 600,
    optimumChargerContinuousRatingA: 50,
    upperTolerance: 1.25,
    ratingBasis: { ...BASIS },
    capacityComputedAtEndVoltage: null,
    anyPeriodAtEndVoltage: null,
    ...overrides,
  };
}

function context(overrides: Partial<MatchContext> = {}): MatchContext {
  return {
    pick: null,
    room: { lengthM: null, widthM: null, heightM: null },
    originId: null,
      priceRule: { now: new Date("2026-11-10T00:00:00Z") },
    maxMatches: 5,
    ...overrides,
  };
}

function makePick(overrides: Partial<MatchDesignPick> = {}): MatchDesignPick {
  return {
    systemId: null,
    price: { amount: 10000, currency: "USD" },
    chargerEnclosureMm: "1800 × 600 × 600 mm",
    batteryEnclosureMm: "1400 × 800 × 700 mm",
    publisherName: "Kereru Power",
    publisherOrgId: "org_kereru",
    dataVintage: "2025",
    ...overrides,
  };
}

function row(id: number, volts: number, ah: number, amps: number): DcSystemCandidateRow {
  return makeCandidateRow({
    id,
    battery_voltage: volts,
    battery_capacity_amp_hours: ah,
    charger_amps: amps,
  });
}

const ids = (result: ReturnType<typeof matchStandardSystems>): number[] =>
  result.matches.map((m) => m.standardSystemId);

/** A3 (a): requirement and rows share {8, 1.8, 25} so the pre-DV-3 cases still assert on
 *  `matches`; `matchStandardSystems` never reads `source`. */
const BASIS = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 } as const;
const NO_ROW_BASIS = {
  capacity_rate_hours: null,
  end_cell_voltage: null,
  capacity_ref_temp_c: null,
} as const;
const listIds = (list: StandardSystemMatch[]): number[] => list.map((m) => m.standardSystemId);

describe("matchStandardSystems", () => {
  it("should keep exactly the OD-33 band (inclusive upper bound), ordered by Ah", () => {
    const rows = [
      row(6, 48, 750, 62.5),
      row(1, 48, 600, 50),
      row(2, 48, 751, 50),
      row(3, 48, 600, 63),
      row(4, 24, 600, 50),
      row(5, 48, 599, 50),
    ];
    const result = matchStandardSystems(requirement(), rows, context());
    expect(ids(result)).toEqual([1, 6]);
    expect(result.totalMatches).toBe(2);
  });

  it("should skip the charger bound when the requirement has no charger rating", () => {
    const rows = [row(1, 48, 600, 63), row(2, 48, 600, 10), row(3, 48, 751, 50)];
    const result = matchStandardSystems(
      requirement({ source: "ieee485", optimumChargerContinuousRatingA: null }),
      rows,
      context(),
    );
    expect(ids(result)).toEqual([2, 1]);
  });

  it("should order by Ah, charger A, id and count before the maxMatches cap", () => {
    const rows = [row(3, 48, 600, 60), row(1, 48, 600, 50), row(2, 48, 600, 50)];
    const result = matchStandardSystems(requirement(), rows, context({ maxMatches: 2 }));
    expect(ids(result)).toEqual([1, 2]);
    expect(result.totalMatches).toBe(3);
  });

  it("should exclude the escalated origin by row id", () => {
    const rows = [row(1, 48, 600, 50), row(2, 48, 650, 50)];
    const result = matchStandardSystems(requirement(), rows, context({ originId: 1 }));
    expect(ids(result)).toEqual([2]);
  });

  it("should exclude the current pick's system id (A1)", () => {
    const rows = [row(1, 48, 600, 50), row(2, 48, 650, 50)];
    const pick = makePick({ systemId: 2 });
    const result = matchStandardSystems(requirement(), rows, context({ pick, originId: null }));
    expect(ids(result)).toEqual([1]);
    expect(result.totalMatches).toBe(1);
  });

  it("should withhold an aged price in every market (OD-37)", () => {
    const rows = [
      makeCandidateRow({ id: 1, publisher_org_id: "org_ebatt", data_vintage: "2019-2020" }),
    ];
    const ctx = context({
      pick: makePick(),
    priceRule: { now: new Date("2026-11-10T00:00:00Z") },
    });
    const [match] = matchStandardSystems(requirement(), rows, ctx).matches;
    expect(match.price).toBeNull();
    expect("priceComparison" in match).toBe(false);
  });

  it("should compare prices only in the pick's currency", () => {
    const ctx = context({ pick: makePick() });
    const run = (overrides: Partial<DcSystemCandidateRow>) =>
      matchStandardSystems(requirement(), [makeCandidateRow({ id: 1, ...overrides })], ctx)
        .matches[0];
    expect(run({ total_price: 9000 }).priceComparison?.lower).toBe(true);
    expect(run({ total_price: 11000 }).priceComparison?.lower).toBe(false);
    const aud = run({ total_price: 9000, currency_type: "AUD" });
    expect(aud.price).toEqual({ amount: 9000, currency: "AUD" });
    expect("priceComparison" in aud).toBe(false);
  });

  it("should give a non-positive price as null with no comparison", () => {
    const ctx = context({ pick: makePick() });
    const [match] = matchStandardSystems(
      requirement(),
      [makeCandidateRow({ id: 1, total_price: 0 })],
      ctx,
    ).matches;
    expect(match.price).toBeNull();
    expect("priceComparison" in match).toBe(false);
  });

  it("should drop a row with a malformed origin and not count it", () => {
    const rows = [
      makeCandidateRow({ id: 1, origin_lat_lng: "not-a-coordinate" }),
      makeCandidateRow({ id: 2 }),
    ];
    const result = matchStandardSystems(requirement(), rows, context());
    expect(ids(result)).toEqual([2]);
    expect(result.totalMatches).toBe(1);
  });

  it("should decorate a match with the row's publisher, version and vintage", () => {
    const rows = [makeCandidateRow({ id: 1, version: 3, publisher_org_id: null })];
    const [match] = matchStandardSystems(requirement(), rows, context()).matches;
    expect(match).toMatchObject({
      standardSystemId: 1,
      version: 3,
      publisherOrgId: "",
      publisherName: "Kereru Power",
      dataVintage: "2025",
      price: { amount: 9000, currency: "USD" },
      enclosureFit: null,
      differences: [],
    });
  });
});

describe("compareOnFit (EBATT-703 Sprint 1)", () => {
  it("should be the one fit comparator: Ah, then charger A, then id", () => {
    const sorted = [
      row(1, 48, 600, 50),
      row(2, 48, 600, 63),
      row(3, 48, 600, 50),
    ]
      .map(mapDcSystemRowToCatalogInput)
      .filter((c): c is DcCatalogSystemInput => c !== null)
      .sort(compareOnFit);
    expect(sorted.map((c) => c.id)).toEqual([1, 3, 2]);
  });
});

describe("DV-3 partition (EBATT-729)", () => {
  it("should keep a same_basis row in matches and list not_stated and different_basis rows", () => {
    const rows = [
      makeCandidateRow({ id: 1, battery_capacity_amp_hours: 600 }),
      makeCandidateRow({ id: 2, battery_capacity_amp_hours: 650, ...NO_ROW_BASIS }),
      makeCandidateRow({
        id: 3,
        battery_capacity_amp_hours: 700,
        capacity_rate_hours: 10,
        end_cell_voltage: 1.8,
        capacity_ref_temp_c: 20,
      }),
    ];
    const result = matchStandardSystems(requirement(), rows, context());
    expect(listIds(result.matches)).toEqual([1]);
    expect(result.matches[0].basisMatch).toBe("same_basis");
    expect(result.matches[0].ratingBasis).toEqual({ ...BASIS });
    expect(listIds(result.noCommonBasis)).toEqual([2, 3]);
    expect(result.noCommonBasis[0].basisMatch).toBe("not_stated");
    expect(result.noCommonBasis[0].ratingBasis).toBeNull();
    expect(result.noCommonBasis[1].basisMatch).toBe("different_basis");
    expect(result.noCommonBasis[1].ratingBasis).toEqual({ rateHours: 10, endCellVoltage: 1.8, refTempC: 20 });
    expect(result.totalMatches).toBe(1);
    expect(result.totalNoCommonBasis).toBe(2);
  });

  it("should list every feasible row as not_stated when the need states no basis", () => {
    const rows = [
      makeCandidateRow({ id: 1, battery_capacity_amp_hours: 600 }),
      makeCandidateRow({ id: 2, battery_capacity_amp_hours: 650, ...NO_ROW_BASIS }),
      makeCandidateRow({
        id: 3,
        battery_capacity_amp_hours: 700,
        capacity_rate_hours: 10,
        capacity_ref_temp_c: 20,
      }),
    ];
    const result = matchStandardSystems(requirement({ ratingBasis: null }), rows, context());
    expect(result.matches).toEqual([]);
    expect(result.totalMatches).toBe(0);
    expect(listIds(result.noCommonBasis)).toEqual([1, 2, 3]);
    for (const m of result.noCommonBasis) expect(m.basisMatch).toBe("not_stated");
    expect(result.totalNoCommonBasis).toBe(3);
  });

  it("should claim no match when every row states a different basis", () => {
    const rows = [makeCandidateRow({ id: 1, battery_capacity_amp_hours: 600 })];
    const result = matchStandardSystems(
      requirement({ ratingBasis: { ...BASIS, endCellVoltage: 1.85 } }),
      rows,
      context(),
    );
    expect(result.totalMatches).toBe(0);
    expect(listIds(result.noCommonBasis)).toEqual([1]);
    expect(result.noCommonBasis[0].basisMatch).toBe("different_basis");
  });

  it("should cap each list at maxMatches and keep both totals and fit order", () => {
    const sameBasis: Array<[number, number, number]> = [
      [11, 600, 62],
      [12, 600, 50],
      [13, 650, 55],
      [14, 650, 55],
      [15, 700, 60],
      [16, 720, 50],
      [17, 750, 62.5],
    ];
    const noBasis: Array<[number, number, number]> = [
      [21, 600, 62],
      [22, 600, 50],
      [23, 650, 55],
      [24, 650, 55],
      [25, 700, 60],
      [26, 720, 50],
      [27, 750, 62.5],
    ];
    const mk = ([id, ah, amps]: [number, number, number], overrides: Partial<DcSystemCandidateRow>) =>
      makeCandidateRow({ id, battery_capacity_amp_hours: ah, charger_amps: amps, ...overrides });
    const rows = [
      ...sameBasis.map((r) => mk(r, {})),
      ...noBasis.map((r) => mk(r, { ...NO_ROW_BASIS })),
    ];
    const result = matchStandardSystems(requirement(), rows, context({ maxMatches: 5 }));
    expect(listIds(result.matches)).toEqual([12, 11, 13, 14, 15]);
    expect(listIds(result.noCommonBasis)).toEqual([22, 21, 23, 24, 25]);
    expect(result.totalMatches).toBe(7);
    expect(result.totalNoCommonBasis).toBe(7);
  });

  it("should exclude the origin and the current pick from both lists", () => {
    const rows = [
      makeCandidateRow({ id: 1, battery_capacity_amp_hours: 600 }),
      makeCandidateRow({ id: 2, battery_capacity_amp_hours: 620 }),
      makeCandidateRow({ id: 3, battery_capacity_amp_hours: 640, ...NO_ROW_BASIS }),
      makeCandidateRow({ id: 4, battery_capacity_amp_hours: 660, ...NO_ROW_BASIS }),
    ];
    const pick = makePick({ systemId: 3 });
    const result = matchStandardSystems(requirement(), rows, context({ pick, originId: 1 }));
    expect(listIds(result.matches)).toEqual([2]);
    expect(listIds(result.noCommonBasis)).toEqual([4]);
    expect(result.totalMatches).toBe(1);
    expect(result.totalNoCommonBasis).toBe(1);
  });

  it("should leave an out-of-tolerance row out of both lists", () => {
    const rows = [
      makeCandidateRow({ id: 1, battery_capacity_amp_hours: 751 }),
      makeCandidateRow({ id: 2, battery_capacity_amp_hours: 751, ...NO_ROW_BASIS }),
    ];
    const result = matchStandardSystems(requirement(), rows, context());
    expect(result.matches).toEqual([]);
    expect(result.noCommonBasis).toEqual([]);
    expect(result.totalMatches).toBe(0);
    expect(result.totalNoCommonBasis).toBe(0);
  });

  it("should withhold the aged price in both lists and decorate a fresh no-basis row", () => {
    const aged = (overrides: Partial<DcSystemCandidateRow>): DcSystemCandidateRow =>
      makeCandidateRow({
        id: 1,
        publisher_org_id: "org_ebatt",
        data_vintage: "2019-2020",
        ...overrides,
      });
    const ctx = context({ pick: makePick() });

    const withBasis = matchStandardSystems(requirement(), [aged({})], ctx);
    expect(listIds(withBasis.matches)).toEqual([1]);
    expect(withBasis.matches[0].price).toBeNull();
    expect("priceComparison" in withBasis.matches[0]).toBe(false);

    const withoutBasis = matchStandardSystems(requirement(), [aged({ ...NO_ROW_BASIS })], ctx);
    expect(listIds(withoutBasis.noCommonBasis)).toEqual([1]);
    expect(withoutBasis.noCommonBasis[0].price).toBeNull();
    expect("priceComparison" in withoutBasis.noCommonBasis[0]).toBe(false);

    const freshBasis = matchStandardSystems(requirement(), [makeCandidateRow({ id: 2 })], ctx);
    const freshPlain = matchStandardSystems(
      requirement(),
      [makeCandidateRow({ id: 2, ...NO_ROW_BASIS })],
      ctx,
    );
    expect(freshPlain.noCommonBasis[0].priceComparison).toEqual({
      currency: "USD",
      projectPrice: 10000,
      matchPrice: 9000,
      lower: true,
    });
    expect(freshPlain.noCommonBasis[0].differences).toEqual(freshBasis.matches[0].differences);
  });
});
