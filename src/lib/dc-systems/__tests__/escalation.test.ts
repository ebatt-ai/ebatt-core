/**
 * EBATT-684 Sprint 1: the escalation contract (spec §4.2, cases 1–4) — the request schema,
 * the pick/row identity check and the stored snapshot shape. Pure; no D1, no clock.
 */
import { describe, expect, it } from "vitest";
import {
  buildEscalatedSnapshot,
  escalateRequestSchema,
  escalationPickMatches,
  NO_PRODUCT_REFS,
  type DcProductRefs,
  type EscalateRequest,
} from "../escalation";

const ESCALATED_AT = "2026-11-10T08:00:00.000Z";

const pick = (id: number, systemVersion?: number): Record<string, unknown> => ({
  system: { id, name: `System ${id}`, chargerModel: "CHG-1" },
  ...(systemVersion === undefined ? {} : { systemVersion }),
  totalPrice: 1234,
});

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    standardSystemId: 684001,
    version: 2,
    choice: "cheapest",
    result: {
      requirement: { rectifierCurrentA: 40, batteryCapacityAh: 200 },
      recommendation: { cheapest: pick(684001, 2), smallest: pick(684002, 1), candidateCount: 2 },
    },
    input: {
      nominalBatteryVoltage: 110,
      depthOfDischargePercent: 80,
      futureGrowthContingencyPercent: "",
      designMarginPercent: 10,
      rechargeRatePercent: 10,
    },
    ...overrides,
  };
}

const parsed = (raw: Record<string, unknown>): EscalateRequest => escalateRequestSchema.parse(raw);

function withPicks(cheapest: unknown, smallest: unknown): Record<string, unknown> {
  return body({
    result: { requirement: {}, recommendation: { cheapest, smallest, candidateCount: 2 } },
  });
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

/** A fully priced pick: all five pick-level keys plus the system's two (Sprint-5 review M1 — the
 *  unpriced fixture must be built by DELETING them, or the absence assertions prove nothing). */
function pricedPick(id: number, systemVersion?: number): Record<string, unknown> {
  return {
    system: { id, name: `System ${id}`, chargerModel: "CHG-1", totalPrice: 1234, currencyType: "USD" },
    ...(systemVersion === undefined ? {} : { systemVersion }),
    estimatedLandedCost: 1234,
    landedCostCurrency: "USD",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    priceIndicative: true,
    dataVintage: "2019-2020",
  };
}

/** The unpriced twin: the price keys deleted, `priceOnRequest` set. */
function withoutPriceKeys(priced: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...(priced.system as Record<string, unknown>) };
  delete system.totalPrice;
  delete system.currencyType;
  out.system = system;
  return out;
}

describe("EBATT-684 escalation contract", () => {
  it("1: should match when the chosen pick names the row and its version, or states no version", () => {
    expect(escalationPickMatches(parsed(body()))).toBe(true);
    expect(escalationPickMatches(parsed(withPicks(pick(684001), null)))).toBe(true);
  });

  it("2: should not match a null pick, a different system id or a different systemVersion", () => {
    expect(escalationPickMatches(parsed({ ...withPicks(null, pick(684001, 2)), choice: "cheapest" }))).toBe(false);
    expect(escalationPickMatches(parsed(withPicks(pick(684999, 2), null)))).toBe(false);
    expect(escalationPickMatches(parsed(withPicks(pick(684001, 3), null)))).toBe(false);
    // smallest is the chosen slot here; cheapest matching does not count.
    expect(escalationPickMatches(parsed({ ...body(), choice: "smallest" }))).toBe(false);
  });

  it("3: should reject an extra top-level key, version 0 and an unknown choice", () => {
    expect(escalateRequestSchema.safeParse(body()).success).toBe(true);
    expect(escalateRequestSchema.safeParse(body({ projectId: "p-1" })).success).toBe(false);
    expect(escalateRequestSchema.safeParse(body({ version: 0 })).success).toBe(false);
    expect(escalateRequestSchema.safeParse(body({ choice: "option" })).success).toBe(false);
  });

  it("4: should store the smallest pick alone, savedAt equal to escalatedAt, and keep input null", () => {
    const request = parsed({ ...withPicks(pick(684002, 1), pick(684001, 2)), choice: "smallest", input: null });
    const snapshot = buildEscalatedSnapshot(request, ESCALATED_AT);
    expect(snapshot.cheapest).toBeNull();
    expect(snapshot.smallest).toEqual(pick(684001, 2));
    expect(snapshot.choice).toBe("smallest");
    expect(snapshot.candidateCount).toBe(2);
    expect(snapshot.escalatedAt).toBe(ESCALATED_AT);
    expect(snapshot.savedAt).toBe(ESCALATED_AT);
    expect(snapshot.input).toBeNull();
    const roundTrip = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
    expect(roundTrip).toHaveProperty("input", null);
    expect(roundTrip).toEqual(snapshot);
  });

  it("4b: should keep the form input echo when the DCSC sends one", () => {
    const snapshot = buildEscalatedSnapshot(parsed(body()), ESCALATED_AT);
    expect(snapshot.cheapest).toEqual(pick(684001, 2));
    expect(snapshot.smallest).toBeNull();
    expect(snapshot.input).toEqual(body().input);
  });

  it("12: should store an unpriced smallest byte-for-byte, no price key at either level, cheapest null", () => {
    const priced = pricedPick(684001, 2);
    // The fixture is priced first, so the absences below are real (not a vacuous `toHaveProperty`).
    for (const key of PICK_PRICE_KEYS) expect(priced).toHaveProperty(key);
    for (const key of SYSTEM_PRICE_KEYS) expect(priced.system).toHaveProperty(key);
    const unpriced = withoutPriceKeys(priced);
    const request = parsed({ ...withPicks(null, unpriced), choice: "smallest" });
    const snapshot = buildEscalatedSnapshot(request, ESCALATED_AT);

    expect(snapshot.cheapest).toBeNull();
    expect(snapshot.smallest).toEqual(unpriced);
    expect(snapshot.smallest).toHaveProperty("priceOnRequest", true);
    for (const key of PICK_PRICE_KEYS) expect(snapshot.smallest).not.toHaveProperty(key);
    for (const key of SYSTEM_PRICE_KEYS) expect(snapshot.smallest?.system).not.toHaveProperty(key);
    // Byte-for-byte through the D1 JSON round-trip (EBATT-709 case 1, first half).
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it("11: should store NO_PRODUCT_REFS when omitted and a third argument verbatim", () => {
    const request = parsed(body());
    expect(buildEscalatedSnapshot(request, ESCALATED_AT).productRefs).toEqual(NO_PRODUCT_REFS);
    expect(NO_PRODUCT_REFS).toEqual({ charger: null, battery: null });
    const refs: DcProductRefs = {
      charger: { componentId: "eltek-flatpack-s-48-1000-he", voltageDc: 48 },
      battery: null,
    };
    const snapshot = buildEscalatedSnapshot(request, ESCALATED_AT, refs);
    expect(snapshot.productRefs).toEqual(refs);
    expect(JSON.parse(JSON.stringify(snapshot))).toHaveProperty("productRefs", refs);
  });
});
