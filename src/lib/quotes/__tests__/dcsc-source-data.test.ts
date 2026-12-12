/**
 * EBATT-729 Sprint 4 — the DCSC quote source-data serialiser, moved to
 * src/lib/quotes/dcsc-source-data.ts and re-exported by useRequestQuote.
 *
 * Cases 1, 2, 3 and 5 of spec §5 Sprint 4: byte identity for a legacy call, the appended
 * `ratingBasis`, the pick-field projection for priced and price-on-request options, and the
 * stored-value reader. The re-export identity case pins §4.9's re-export.
 *
 * EBATT-766 Sprint 2: every call passes the REQUIRED `premises`; case 1 now pins the payload
 * without `ratingBasis` (premises written after `totalLoadWatts`), and the EBATT-766 block
 * covers `dcscSizingPremises` and the premise check on the serialized output.
 */
import { describe, expect, it } from "vitest";
import {
  dcscPickSourceFields,
  dcscSizingPremises,
  readStoredRatingBasis,
  serializeDcscSourceData,
} from "@/lib/quotes/dcsc-source-data";
import { checkSizingPremisesJson } from "@/lib/quotes/sizing-premises";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";
import * as lib from "@/lib/quotes/dcsc-source-data";
import * as hook from "@/hooks/useRequestQuote";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type {
  DcSystemCalculationInput,
  DcSystemNumericOutputs,
} from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";

/** EBATT-766: one premise set for every serializer call in this file. */
const premises: DcscSizingPremises = {
  loadProfile: [{ isContinuous: true, powerWatts: 2400, durationMinutes: 240 }],
  durationMinutes: 240,
  temperatureC: 25,
  depthOfDischargePercent: 85,
};

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 4800,
  designEnergyDemandWh: 5280,
  optimumBatteryCapacityAh: 200.4,
  continuousLoadCurrentA: 21.8,
  optimumChargerContinuousRatingA: 60.7,
};

const BASIS_8_1_8_25 = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };

/** A priced recommendation payload; `ratingBasis` is absent unless an override sets it. */
function makePricedPayload(
  overrides: Partial<DcRecommendedSystemPayload> = {},
): DcRecommendedSystemPayload {
  return {
    system: {
      id: 729001,
      batteryVoltage: 60,
      chargerAmps: 55,
      batteryCapacityAmpHours: 640,
      chargerEnclosureHeightMm: 2100,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 800,
      chargerEnclosureDescription: "Charger cabinet",
      batteryEnclosureHeightMm: 2100,
      batteryEnclosureWidthMm: 1200,
      batteryEnclosureDepthMm: 800,
      batteryEnclosureDescription: "Battery cabinet",
      chargerInputSupply: 3,
      chargerInputMcbPolesCount: 3,
      chargerInputMcbPolesRating: 100,
      vendorDescription: "RA729 vendor system",
      countryOfOrigin: "New Zealand",
      originLatitudeDeg: -36.8485,
      originLongitudeDeg: 174.7633,
      totalPrice: 10_000,
      currencyType: "USD",
    },
    surplusChargingCapacity: 0.2,
    surplusBatteryCapacity: 0.15,
    typicalHeatLoadW: 120,
    footprintSqMm: 200_000,
    genericSystemId: "60V.55A.640Ah",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost: 10_000,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2026",
    priceIndicative: true,
    publisherName: "Kereru Power",
    systemVersion: 1,
    ...overrides,
  };
}

/** A price-on-request option: no price key at either level (OD-15). */
function makeHiddenOption(
  overrides: Partial<DcRecommendedSystemPayload> = {},
): DcPriceOnRequestOptionPayload {
  const {
    system: { totalPrice: _totalPrice, currencyType: _currencyType, ...system },
    estimatedLandedCost: _estimatedLandedCost,
    landedCostCurrency: _landedCostCurrency,
    landedCostCurrencyConversion: _landedCostCurrencyConversion,
    deliveryCostFactor: _deliveryCostFactor,
    priceIndicative: _priceIndicative,
    ...rest
  } = makePricedPayload(overrides);
  return { ...rest, system, priceOnRequest: true };
}

describe("serializeDcscSourceData (EBATT-729)", () => {
  it("case 1: without ratingBasis emits the pinned string (premises after totalLoadWatts), and undefined drops the key", () => {
    const expected =
      '{"calculationType":"dcsc_configurator","nominalBatteryVoltage":110,' +
      '"optimumBatteryCapacityAh":200.4,"optimumChargerContinuousRatingA":60.7,' +
      '"continuousLoadCurrentA":21.8,"totalLoadWatts":2400,' +
      '"loadProfile":[{"isContinuous":true,"powerWatts":2400,"durationMinutes":240}],' +
      '"durationMinutes":240,"temperatureC":25,"depthOfDischargePercent":85,"choice":"cheapest",' +
      '"selectedSystemId":"sys-9","estimatedLandedCost":12345,"landedCostCurrency":"USD",' +
      '"dataVintage":"2019-2020","reviewStatus":"unreviewed",' +
      `"capacityBasisNote":${JSON.stringify(DESIGN_AID_NOTE)}}`;

    const legacy = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "cheapest",
      selectedSystemId: "sys-9",
      estimatedLandedCost: 12345,
      landedCostCurrency: "USD",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      premises,
    });
    const explicitUndefined = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "cheapest",
      selectedSystemId: "sys-9",
      estimatedLandedCost: 12345,
      landedCostCurrency: "USD",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      ratingBasis: undefined,
      premises,
    });

    expect(legacy).toBe(expected);
    expect(explicitUndefined).toBe(legacy);
  });

  it("case 2: appends ratingBasis last, and stores null as null", () => {
    const stated = serializeDcscSourceData({
      nominalBatteryVoltage: 60,
      requirement,
      choice: "cheapest",
      dataVintage: "2026",
      reviewStatus: "unreviewed",
      ratingBasis: BASIS_8_1_8_25,
      premises,
    });
    const parsedStated = JSON.parse(stated) as Record<string, unknown>;
    expect(Object.keys(parsedStated).at(-1)).toBe("ratingBasis");
    expect(parsedStated.ratingBasis).toEqual(BASIS_8_1_8_25);

    const unstated = serializeDcscSourceData({
      nominalBatteryVoltage: 60,
      requirement,
      choice: "cheapest",
      dataVintage: "2026",
      reviewStatus: "unreviewed",
      ratingBasis: null,
      premises,
    });
    const parsedUnstated = JSON.parse(unstated) as Record<string, unknown>;
    expect(Object.keys(parsedUnstated).at(-1)).toBe("ratingBasis");
    expect(parsedUnstated.ratingBasis).toBeNull();
  });
});

describe("DCSC sizing premises (EBATT-766)", () => {
  const input: DcSystemCalculationInput = {
    nominalBatteryVoltage: 60,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 1000, durationMinutes: 60, startMinutes: 0, stopMinutes: 60 },
      { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
    ],
  };

  it("should return the load rows without start/stop minutes, the longest duration, temperature and DoD", () => {
    expect(dcscSizingPremises(input)).toEqual({
      loadProfile: [
        { isContinuous: true, powerWatts: 1000, durationMinutes: 60 },
        { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
      ],
      durationMinutes: 60,
      temperatureC: 25,
      depthOfDischargePercent: 85,
    });
    const [first] = dcscSizingPremises(input).loadProfile;
    expect("startMinutes" in first).toBe(false);
    expect("stopMinutes" in first).toBe(false);
  });

  it("should serialize a payload that passes the dcsc premise check, premises after totalLoadWatts and ratingBasis last", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 60,
      requirement,
      choice: "option",
      dataVintage: "2026",
      reviewStatus: "unreviewed",
      ratingBasis: BASIS_8_1_8_25,
      premises: dcscSizingPremises(input),
    });
    expect(checkSizingPremisesJson("dcsc_configurator", json)).toEqual({ ok: true });
    const keys = Object.keys(JSON.parse(json) as Record<string, unknown>);
    const at = keys.indexOf("totalLoadWatts");
    expect(keys.slice(at, at + 6)).toEqual([
      "totalLoadWatts",
      "loadProfile",
      "durationMinutes",
      "temperatureC",
      "depthOfDischargePercent",
      "choice",
    ]);
    expect(keys.at(-1)).toBe("ratingBasis");
  });
});

describe("dcscPickSourceFields (EBATT-729)", () => {
  it("case 3: a priced option carries its price keys and no priceOnRequest", () => {
    const priced = makePricedPayload({ ratingBasis: BASIS_8_1_8_25 });
    const fields = dcscPickSourceFields(priced);
    const roundTripped = JSON.parse(JSON.stringify(fields)) as Record<string, unknown>;

    expect(fields.estimatedLandedCost).toBe(10_000);
    expect(fields.landedCostCurrency).toBe("USD");
    expect("priceOnRequest" in roundTripped).toBe(false);
    expect(fields.selectedSystemId).toBe(priced.genericSystemId);
    expect(fields.dataVintage).toBe(priced.dataVintage);
    expect(fields.reviewStatus).toBe(priced.reviewStatus);
    expect(fields.publisherName).toBe(priced.publisherName);
    expect(fields.systemVersion).toBe(priced.systemVersion);
    expect(fields.ratingBasis).toEqual(BASIS_8_1_8_25);
  });

  it("case 3: a price-on-request option carries priceOnRequest and no price key", () => {
    const hidden = makeHiddenOption({ ratingBasis: null });
    const fields = dcscPickSourceFields(hidden);
    const roundTripped = JSON.parse(JSON.stringify(fields)) as Record<string, unknown>;

    expect(fields.priceOnRequest).toBe(true);
    expect("estimatedLandedCost" in roundTripped).toBe(false);
    expect("landedCostCurrency" in roundTripped).toBe(false);
    expect(fields.selectedSystemId).toBe(hidden.genericSystemId);
    expect(fields.dataVintage).toBe(hidden.dataVintage);
    expect(fields.reviewStatus).toBe(hidden.reviewStatus);
    expect(fields.publisherName).toBe(hidden.publisherName);
    expect(fields.systemVersion).toBe(hidden.systemVersion);
    expect(fields.ratingBasis).toBeNull();
  });

  it("case 3: an option with no ratingBasis key projects ratingBasis as undefined", () => {
    const fields = dcscPickSourceFields(makePricedPayload());
    expect(fields.ratingBasis).toBeUndefined();
    expect("ratingBasis" in JSON.parse(JSON.stringify(fields))).toBe(false);
  });
});

describe("readStoredRatingBasis (EBATT-729)", () => {
  it("case 5: returns the three members of a valid object, dropping extra keys", () => {
    expect(readStoredRatingBasis({ rateHours: 8, endCellVoltage: 1.8, refTempC: 25 })).toEqual(
      BASIS_8_1_8_25,
    );
    expect(
      readStoredRatingBasis({ rateHours: 10, endCellVoltage: 1.8, refTempC: 20, extra: true }),
    ).toEqual({ rateHours: 10, endCellVoltage: 1.8, refTempC: 20 });
  });

  it("case 5: returns null for a stored null", () => {
    expect(readStoredRatingBasis(null)).toBeNull();
  });

  it("case 5: returns undefined for absent or malformed values", () => {
    const malformed: unknown[] = [
      undefined,
      "8h",
      [],
      { rateHours: 8, endCellVoltage: 1.8 },
      { rateHours: 8, endCellVoltage: 1.8, refTempC: Number.NaN },
      { rateHours: 8, endCellVoltage: 1.8, refTempC: Infinity },
      { rateHours: "8", endCellVoltage: 1.8, refTempC: 25 },
    ];
    for (const value of malformed) {
      expect(readStoredRatingBasis(value)).toBeUndefined();
    }
  });
});

describe("re-export identity (EBATT-729 §4.9)", () => {
  it("keeps useRequestQuote's exports the same functions as the new module", () => {
    expect(hook.serializeDcscSourceData).toBe(lib.serializeDcscSourceData);
    expect(hook.dcscPickSourceFields).toBe(lib.dcscPickSourceFields);
  });
});
