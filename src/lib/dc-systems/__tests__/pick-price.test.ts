/**
 * EBATT-709 Sprint 1, spec cases 2–5: the read-time view of a stored pick and the PDF field.
 * Case 1 (parity with the server rule) lives in market-recommend.test.ts, which already mocks
 * `server-only` (plan fallback F1). Every date here is a literal (A8): no test reads the real clock.
 */
import { describe, expect, it } from "vitest";
import { pickCostField, priceOnRequestText, pricedPick } from "../pick-price";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
  DcRecommendOptionPayload,
} from "../types";

function priced(overrides: Partial<DcRecommendedSystemPayload> = {}): DcRecommendedSystemPayload {
  return {
    system: {
      id: 709001,
      batteryVoltage: 48,
      chargerAmps: 100,
      batteryCapacityAmpHours: 400,
      chargerEnclosureHeightMm: 2100,
      chargerEnclosureWidthMm: 600,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Floor-standing",
      batteryEnclosureHeightMm: 2100,
      batteryEnclosureWidthMm: 1200,
      batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Floor-standing",
      chargerInputSupply: 230,
      chargerInputMcbPolesCount: 1,
      chargerInputMcbPolesRating: 16,
      vendorDescription: "Eltek",
      countryOfOrigin: "SINGAPORE",
      originLatitudeDeg: 1.342051,
      originLongitudeDeg: 103.942513,
      totalPrice: 12345,
      currencyType: "USD",
    },
    surplusChargingCapacity: 10,
    surplusBatteryCapacity: 20,
    typicalHeatLoadW: 300,
    footprintSqMm: 1_080_000,
    genericSystemId: "48V.100A.400Ah",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost: 12345,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    ...overrides,
  };
}

/** The priced payload minus every price key, at both levels — the withheld variant. */
function unpriced(): DcPriceOnRequestOptionPayload {
  const p = priced();
  const { totalPrice: _t, currencyType: _c, ...system } = p.system;
  return {
    system,
    surplusChargingCapacity: p.surplusChargingCapacity,
    surplusBatteryCapacity: p.surplusBatteryCapacity,
    typicalHeatLoadW: p.typicalHeatLoadW,
    footprintSqMm: p.footprintSqMm,
    genericSystemId: p.genericSystemId,
    reviewStatus: p.reviewStatus,
    dataVintage: p.dataVintage,
    priceOnRequest: true,
  };
}

describe("pricedPick (EBATT-709 case 2)", () => {
  it("should return null for the price-on-request variant", () => {
    expect(pricedPick(unpriced())).toBeNull();
  });

  it("should return the same object for a priced pick", () => {
    const pick = priced();
    expect(pricedPick(pick)).toBe(pick);
  });

  it("should return null when the landed cost is missing at runtime", () => {
    // A stored JSON payload can lack the key; the cast supplies the shape TS forbids.
    const { estimatedLandedCost: _cost, ...rest } = priced();
    const stored = rest as unknown as DcRecommendOptionPayload;
    expect(pricedPick(stored)).toBeNull();
  });
});

describe("pricedPick with asOf (EBATT-709 case 3)", () => {
  const asOf = new Date("2026-11-14T00:00:00Z");

  it("should withhold an aged stored price", () => {
    expect(pricedPick(priced({ dataVintage: "2019-2020" }), asOf)).toBeNull();
  });

  it("should keep a current-vintage stored price", () => {
    const pick = priced({ dataVintage: "2026" });
    expect(pricedPick(pick, asOf)).toBe(pick);
  });

  it("should leave a live result untouched when no asOf is given", () => {
    const pick = priced({ dataVintage: "2019-2020" });
    expect(pricedPick(pick)).toBe(pick);
  });

  it("should withhold a stored pick with no dataVintage at runtime", () => {
    const { dataVintage: _v, ...rest } = priced();
    const stored = rest as unknown as DcRecommendOptionPayload;
    expect(pricedPick(stored, asOf)).toBeNull();
  });
});

describe("priceOnRequestText (EBATT-709 case 4)", () => {
  it("should name the vintage when there is one", () => {
    expect(priceOnRequestText({ dataVintage: "2019-2020" })).toBe("Price on request · 2019-2020");
  });

  it("should fall back to the bare text with no vintage", () => {
    expect(priceOnRequestText({})).toBe("Price on request");
  });
});

describe("pickCostField (EBATT-709 case 5)", () => {
  const asOf = new Date("2026-11-14T00:00:00Z");
  const format = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

  it("should print the price-on-request field for an aged stored pick", () => {
    expect(pickCostField(priced({ dataVintage: "2019-2020" }), asOf, format)).toEqual({
      label: "Price",
      value: "Price on request · 2019-2020",
    });
  });

  it("should print the indicative landed cost for a current-vintage pick", () => {
    expect(pickCostField(priced({ dataVintage: "2026" }), asOf, format)).toEqual({
      label: "Indicative Landed Cost",
      value: "12,345 USD",
    });
  });
});
