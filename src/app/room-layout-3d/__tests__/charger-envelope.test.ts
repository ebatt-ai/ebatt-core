/**
 * EBATT-405 Sprint 1 — resolveChargerEnvelope unit tests.
 * Fixtures follow the real `DcSystemResultSnapshot` shape
 * (`src/lib/dc-systems/dc-persistence.ts:31-46`).
 */
import { describe, it, expect } from "vitest";
import {
  resolveChargerEnvelope,
  type ChargerEnvelope,
} from "../charger-envelope";
import {
  buildEscalatedSnapshot,
  escalateRequestSchema,
} from "@/lib/dc-systems/escalation";

type Json = Record<string, unknown>;

function payload(overrides: Json = {}, systemOverrides: Json = {}): Json {
  return {
    genericSystemId: "GEN-110V-100A",
    reviewStatus: "unreviewed",
    dataVintage: "2019",
    priceIndicative: true,
    estimatedLandedCost: 12345.67,
    landedCostCurrency: "SGD",
    typicalHeatLoadW: 420,
    system: {
      id: 42,
      chargerEnclosureHeightMm: 2100,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Charger cubicle 2100x800x600",
      batteryEnclosureHeightMm: 1800,
      batteryEnclosureWidthMm: 900,
      batteryEnclosureDepthMm: 500,
      batteryEnclosureDescription: "Battery cubicle",
      vendorDescription: "Acme PowerLine 110V/100A",
      ...systemOverrides,
    },
    ...overrides,
  };
}

function snapshot(cheapest: unknown, smallest: unknown = null): Json {
  return {
    requirement: {},
    cheapest,
    smallest,
    candidateCount: 2,
    input: {},
    savedAt: "2026-08-14T00:00:00.000Z",
  };
}

describe("resolveChargerEnvelope", () => {
  it("should return the cheapest system's charger dims when both cheapest and smallest are present", () => {
    const result = resolveChargerEnvelope(
      snapshot(
        payload(),
        payload({ genericSystemId: "GEN-SMALL" }, { id: 7, chargerEnclosureWidthMm: 400 }),
      ),
    );
    expect(result).not.toBeNull();
    expect(result?.systemId).toBe(42);
    expect(result?.genericSystemId).toBe("GEN-110V-100A");
    expect(result?.heightMm).toBe(2100);
    expect(result?.widthMm).toBe(800);
    expect(result?.depthMm).toBe(600);
    // EBATT-768 case 4: a configurator save records both picks and no choice.
    expect(result?.pick).toEqual({ slot: "cheapest", chosen: false });
  });

  it("should fall back to smallest when cheapest is null", () => {
    const result = resolveChargerEnvelope(
      snapshot(null, payload({ genericSystemId: "GEN-SMALL" }, { id: 7 })),
    );
    expect(result?.systemId).toBe(7);
    expect(result?.genericSystemId).toBe("GEN-SMALL");
  });

  it("should fall back to smallest when cheapest is present but invalid", () => {
    const result = resolveChargerEnvelope(
      snapshot(
        payload({}, { chargerEnclosureHeightMm: 0 }),
        payload({ genericSystemId: "GEN-SMALL" }, { id: 7 }),
      ),
    );
    expect(result?.systemId).toBe(7);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty object", {}],
    ["a string", "not-a-snapshot"],
    ["a number", 17],
    ["an array", []],
    ["a snapshot whose payload has no system", snapshot({ genericSystemId: "G" })],
    ["a snapshot with both slots null", snapshot(null, null)],
  ])("should return null for %s", (_label, input) => {
    expect(resolveChargerEnvelope(input)).toBeNull();
  });

  it.each([
    "chargerEnclosureHeightMm",
    "chargerEnclosureWidthMm",
    "chargerEnclosureDepthMm",
  ])("should return null when %s is <= 0 (mirrors dc-scene-bridge.ts:62)", (dim) => {
    expect(resolveChargerEnvelope(snapshot(payload({}, { [dim]: 0 })))).toBeNull();
    expect(resolveChargerEnvelope(snapshot(payload({}, { [dim]: -1 })))).toBeNull();
  });

  it.each([
    ["a string", "800"],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("should return null when a dim is %s", (_label, value) => {
    expect(
      resolveChargerEnvelope(snapshot(payload({}, { chargerEnclosureWidthMm: value }))),
    ).toBeNull();
  });

  it("should carry reviewStatus / dataVintage / landed-cost fields through verbatim", () => {
    const result = resolveChargerEnvelope(snapshot(payload())) as ChargerEnvelope;
    expect(result.reviewStatus).toBe("unreviewed");
    expect(result.dataVintage).toBe("2019");
    expect(result.estimatedLandedCost).toBe(12345.67);
    expect(result.landedCostCurrency).toBe("SGD");
  });

  it("should never upgrade provenance: absent reviewStatus falls back to 'unreviewed'", () => {
    const raw = payload();
    delete raw.reviewStatus;
    delete raw.dataVintage;
    const result = resolveChargerEnvelope(snapshot(raw)) as ChargerEnvelope;
    expect(result.reviewStatus).toBe("unreviewed");
    expect(result.dataVintage).toBe("");
  });

  it("should map description from chargerEnclosureDescription and vendorDescription separately", () => {
    const result = resolveChargerEnvelope(snapshot(payload())) as ChargerEnvelope;
    expect(result.description).toBe("Charger cubicle 2100x800x600");
    expect(result.vendorDescription).toBe("Acme PowerLine 110V/100A");
  });

  it("should default estimatedLandedCost / landedCostCurrency to null when absent, without throwing", () => {
    const raw = payload();
    delete raw.estimatedLandedCost;
    delete raw.landedCostCurrency;
    const result = resolveChargerEnvelope(snapshot(raw)) as ChargerEnvelope;
    expect(result.estimatedLandedCost).toBeNull();
    expect(result.landedCostCurrency).toBeNull();
  });
});

/** EBATT-768 (#689): the Send-to-Studio `choice` decides the slot. */
describe("resolveChargerEnvelope — Send-to-Studio choice (EBATT-768)", () => {
  const cheap = (): Json => payload();
  const small = (systemOverrides: Json = {}): Json =>
    payload(
      { genericSystemId: "GEN-SMALL" },
      { id: 7, chargerEnclosureHeightMm: 1800, chargerEnclosureWidthMm: 400, chargerEnclosureDepthMm: 500, ...systemOverrides },
    );
  const withChoice = (base: Json, choice: unknown): Json => ({ ...base, choice });

  it("should resolve the smallest system when the snapshot's choice is smallest (case 1)", () => {
    const result = resolveChargerEnvelope(withChoice(snapshot(cheap(), small()), "smallest"));
    expect(result?.systemId).toBe(7);
    expect(result?.genericSystemId).toBe("GEN-SMALL");
    expect([result?.heightMm, result?.widthMm, result?.depthMm]).toEqual([1800, 400, 500]);
    expect(result?.pick).toEqual({ slot: "smallest", chosen: true });
  });

  it("should resolve the cheapest system as chosen when the snapshot's choice is cheapest (case 2)", () => {
    const result = resolveChargerEnvelope(withChoice(snapshot(cheap(), small()), "cheapest"));
    expect(result?.systemId).toBe(42);
    expect(result?.pick).toEqual({ slot: "cheapest", chosen: true });
  });

  it("should resolve the chosen smallest system from the real escalation snapshot (case 3)", () => {
    const body = escalateRequestSchema.parse({
      standardSystemId: 7,
      version: 1,
      choice: "smallest",
      result: {
        requirement: {},
        recommendation: { cheapest: cheap(), smallest: small(), candidateCount: 2 },
      },
      input: null,
    });
    const stored = buildEscalatedSnapshot(body, "2026-11-23T00:00:00.000Z");
    expect(stored.cheapest).toBeNull();
    const result = resolveChargerEnvelope(stored);
    expect(result?.systemId).toBe(7);
    expect(result?.pick).toEqual({ slot: "smallest", chosen: true });
  });

  it("should fall back to smallest, not chosen, when there is no choice and cheapest is invalid (case 5)", () => {
    const result = resolveChargerEnvelope(
      snapshot(payload({}, { chargerEnclosureWidthMm: 0 }), small()),
    );
    expect(result?.systemId).toBe(7);
    expect(result?.pick).toEqual({ slot: "smallest", chosen: false });
  });

  it("should return null, never the cheapest system, when the chosen smallest pick is invalid (case 6)", () => {
    const stored = withChoice(snapshot(cheap(), small({ chargerEnclosureHeightMm: 0 })), "smallest");
    expect(resolveChargerEnvelope(stored)).toBeNull();
  });

  it("should return null when the chosen smallest slot is null and cheapest is valid (case 7)", () => {
    expect(resolveChargerEnvelope(withChoice(snapshot(cheap(), null), "smallest"))).toBeNull();
  });

  it.each([
    ["the string biggest", "biggest"],
    ["a number", 7],
    ["null", null],
  ])("should treat a choice of %s as no choice and resolve cheapest, not chosen (case 8)", (_label, choice) => {
    const result = resolveChargerEnvelope(withChoice(snapshot(cheap(), small()), choice));
    expect(result?.systemId).toBe(42);
    expect(result?.pick).toEqual({ slot: "cheapest", chosen: false });
  });
});
