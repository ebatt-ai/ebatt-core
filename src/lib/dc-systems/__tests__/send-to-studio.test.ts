/**
 * EBATT-684 Sprint 3 — spec §5 Sprint 3 cases 1–4: the held DC system is derived from the
 * project's persisted escalation (dcSendFromProject); the sessionStorage bridge is retired.
 * Pure function, node env, fixed timestamps.
 */
import { describe, expect, it } from "vitest";
import type { DcRecommendOptionPayload, DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import * as sendToStudio from "../send-to-studio";
import { dcSendFromProject } from "../send-to-studio";

const ESCALATED_AT = "2026-11-10T00:00:00.000Z";
const ORIGIN = { standardSystemId: 12956, version: 1 };

/** Row-12956-shaped recommendation (the EBATT-304 probe literals). */
function mkRecommendation(): DcRecommendedSystemPayload {
  return {
    system: {
      id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750,
      chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Freestanding charger cabinet",
      batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Battery stand",
      chargerInputSupply: 415, chargerInputMcbPolesCount: 3, chargerInputMcbPolesRating: 63,
      vendorDescription: "Vendor system 12956", countryOfOrigin: "Australia",
      originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
      totalPrice: 38500, currencyType: "AUD",
    },
    systemVersion: 1,
    surplusChargingCapacity: 0.0759, surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673, footprintSqMm: 1640000, genericSystemId: "GS-12956",
    landedCostCurrencyConversion: 0.65, deliveryCostFactor: 1.05,
    estimatedLandedCost: 26280, landedCostCurrency: "USD",
    reviewStatus: "unreviewed", dataVintage: "2019-2020", priceIndicative: true,
  };
}

/** A DcEscalatedSnapshot-shaped dcSystemResult for one pick. */
function mkSnapshot(choice: "cheapest" | "smallest", pick: unknown = mkRecommendation()): Record<string, unknown> {
  return {
    requirement: {}, candidateCount: 1, input: null, savedAt: ESCALATED_AT,
    cheapest: choice === "cheapest" ? pick : null,
    smallest: choice === "smallest" ? pick : null,
    choice, escalatedAt: ESCALATED_AT,
  };
}

/** EBATT-709: the price keys a price-on-request pick must not carry, at either level. */
const PICK_PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
] as const;
const SYSTEM_PRICE_KEYS = ["totalPrice", "currencyType"] as const;

/** The unpriced twin of the priced fixture (test-only cast: the true variant). */
function withoutPriceKeys(priced: DcRecommendedSystemPayload): DcRecommendOptionPayload {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...priced.system };
  delete system.totalPrice;
  delete system.currencyType;
  out.system = system;
  return out as unknown as DcRecommendOptionPayload;
}

describe("dcSendFromProject (EBATT-684 Sprint 3)", () => {
  it("should derive the held system from an origin pair and an escalated snapshot (case 1)", () => {
    for (const choice of ["cheapest", "smallest"] as const) {
      const out = dcSendFromProject({ dcOrigin: ORIGIN, dcSystemResult: mkSnapshot(choice) });
      expect(out).toEqual({
        version: 1, savedAt: Date.parse(ESCALATED_AT), choice, recommendation: mkRecommendation(),
      });
    }
  });

  it("should return null without an origin, a project or an object snapshot (case 2)", () => {
    expect(dcSendFromProject(null)).toBeNull();
    expect(dcSendFromProject({ dcSystemResult: mkSnapshot("cheapest") })).toBeNull();
    expect(dcSendFromProject({ dcOrigin: null, dcSystemResult: mkSnapshot("cheapest") })).toBeNull();
    expect(dcSendFromProject({ dcOrigin: ORIGIN, dcSystemResult: null })).toBeNull();
    expect(dcSendFromProject({ dcOrigin: ORIGIN, dcSystemResult: "snapshot" })).toBeNull();
  });

  it("should return null for a null pick, a bad enclosure dim or an unparseable escalatedAt (case 3)", () => {
    const rec = mkRecommendation();
    const cases: unknown[] = [
      { ...mkSnapshot("cheapest"), cheapest: null },
      mkSnapshot("cheapest", { ...rec, system: { ...rec.system, batteryEnclosureWidthMm: Number.NaN } }),
      mkSnapshot("cheapest", { ...rec, system: { ...rec.system, chargerEnclosureDepthMm: "600" } }),
      { ...mkSnapshot("cheapest"), escalatedAt: "not a date" },
      { ...mkSnapshot("cheapest"), choice: undefined }, // a DCSC save, not an escalation
    ];
    for (const dcSystemResult of cases) {
      expect(dcSendFromProject({ dcOrigin: ORIGIN, dcSystemResult })).toBeNull();
    }
  });

  it("should return an unpriced held pick with no price key alive (EBATT-709 case 1)", () => {
    const unpriced = withoutPriceKeys(mkRecommendation());
    const out = dcSendFromProject({ dcOrigin: ORIGIN, dcSystemResult: mkSnapshot("smallest", unpriced) });

    expect(out).not.toBeNull();
    expect(out?.recommendation).toEqual(unpriced);
    expect(out?.recommendation).toHaveProperty("priceOnRequest", true);
    for (const key of PICK_PRICE_KEYS) expect(out?.recommendation).not.toHaveProperty(key);
    for (const key of SYSTEM_PRICE_KEYS) expect(out?.recommendation.system).not.toHaveProperty(key);
    // The enclosure spine still holds: the seven dimensions survive the transform.
    expect(out?.recommendation.system.chargerEnclosureWidthMm).toBe(1800);
  });

  it("should export no sessionStorage bridge symbol (case 4)", () => {
    const keys = Object.keys(sendToStudio);
    for (const retired of ["writeDcSendPayload", "readDcSendPayload", "DC_SEND_STORAGE_KEY", "DC_SEND_TTL_MS"]) {
      expect(keys).not.toContain(retired);
    }
  });
});
