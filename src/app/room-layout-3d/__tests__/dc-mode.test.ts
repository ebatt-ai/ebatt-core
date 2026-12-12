// @vitest-environment jsdom
/**
 * EBATT-306 Sprint 4 — DC-mode pure client core tests (plan §7, 7 cases).
 * Case 1 is the §8.A-C probe-body pinning test: it deep-equals
 * buildOptimizeBody(deriveDcSpatialInputs(...)) against the exact JSON the
 * Sprint-6 runtime probe POSTs (spec §8.2). jsdom pragma because INITIAL_FORM
 * comes from DesignFormPanel (the rack-mode.test.ts precedent).
 */
import { describe, expect, it } from "vitest";

import type { DcRecommendOptionPayload, DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import { buildOptimizeBody } from "../sector-wiring";
import {
  NO_DC_PAYLOAD_ERROR,
  dcInfeasibilityMessage,
  deriveDcSpatialInputs,
  validateDcDesignForm,
} from "../dc-mode";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";

/** Row-12956 payload literal (migration 0064): charger 2100/1800/600 H/W/D,
 *  battery enclosure 2100/1200/600. dataVintage "2019-2020" — ASCII hyphen.
 *  Copied verbatim from dc-scene-bridge.test.ts L19–47 (fixtures are not
 *  imported across test files — house style). */
const rec12956: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198,
    batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200,
    batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
    totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12,
  surplusBatteryCapacity: 0.08,
  typicalHeatLoadW: 1234,
  footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH",
  landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05,
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  priceIndicative: true,
};

/** The 207-row "No battery cabinet" case: 0×0×0 battery enclosure (§2.5). */
const recNoBattery: DcRecommendedSystemPayload = {
  ...rec12956,
  system: {
    ...rec12956.system,
    batteryEnclosureHeightMm: 0,
    batteryEnclosureWidthMm: 0,
    batteryEnclosureDepthMm: 0,
    batteryEnclosureDescription: "",
  },
};

/** Row-10775-shaped payload (§2.6 extreme dims are real data): battery
 *  enclosure 18 400 W × 800 D mm; charger 1800 W × 600 D mm. */
const rec10775: DcRecommendedSystemPayload = {
  ...rec12956,
  system: {
    ...rec12956.system,
    id: 10775,
    batteryEnclosureWidthMm: 18400,
    batteryEnclosureDepthMm: 800,
  },
};

/** EBATT-709: the price keys a price-on-request pick must not carry, at either level. */
const PICK_PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
] as const;
const SYSTEM_PRICE_KEYS = ["totalPrice", "currencyType"] as const;

/** The unpriced twin of a priced fixture (test-only cast: the true variant). */
function withoutPriceKeys(priced: DcRecommendedSystemPayload): DcRecommendOptionPayload {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...priced.system };
  for (const key of SYSTEM_PRICE_KEYS) delete system[key];
  out.system = system;
  return out as unknown as DcRecommendOptionPayload;
}

/** rec12956 with its price withheld, and the 18.40 × 0.80 m twin for the message case. */
const recUnpriced = withoutPriceKeys(rec12956);
const rec10775Unpriced = withoutPriceKeys(rec10775);

const probeRoom = { roomLength: 10, roomWidth: 8, roomHeight: 3 };

describe("deriveDcSpatialInputs (plan §7 cases 1–3)", () => {
  it("case 1: buildOptimizeBody(deriveDcSpatialInputs(...)) deep-equals the §8.A-C probe body", () => {
    const body = buildOptimizeBody(deriveDcSpatialInputs(rec12956, probeRoom, "balanced"));
    expect(body).toEqual({
      room: { length: 10, width: 8, height: 3 },
      batteryWidth: 1.8,
      batteryDepth: 0.6,
      batteryHeight: 2.1,
      batteryCount: 2,
      systemVoltage: 108,
      weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
    });
    // Genuine key ABSENCE (the rack-mode.test.ts case-6 convention): toEqual
    // alone would pass with `unitWeightKg: undefined` present (§2.8).
    expect("unitWeightKg" in body).toBe(false);
  });

  it("case 2: element-wise max slot over two enclosures — 1.8/0.6/2.1 m, count 2", () => {
    const inputs = deriveDcSpatialInputs(rec12956, probeRoom, "balanced");
    expect(inputs.batteryWidth).toBe(1.8); // max(1800, 1200) / 1000
    expect(inputs.batteryDepth).toBe(0.6); // max(600, 600) / 1000
    expect(inputs.batteryHeight).toBe(2.1); // max(2100, 2100) / 1000
    expect(inputs.batteryCount).toBe(2);
  });

  it("case 3: 0×0×0 battery enclosure (the 207-row case) → charger dims verbatim, count 1", () => {
    const inputs = deriveDcSpatialInputs(recNoBattery, probeRoom, "balanced");
    expect(inputs.batteryWidth).toBe(1.8);
    expect(inputs.batteryDepth).toBe(0.6);
    expect(inputs.batteryHeight).toBe(2.1);
    expect(inputs.batteryCount).toBe(1);
  });
});

describe("validateDcDesignForm (plan §7 cases 4–5)", () => {
  it("case 4: non-positive/NaN room dims each reject with the exact error string", () => {
    const bad: Array<Partial<FormState>> = [
      { roomLength: "0" },
      { roomWidth: "-1" },
      { roomHeight: "abc" },
    ];
    for (const patch of bad) {
      expect(validateDcDesignForm({ ...INITIAL_FORM, ...patch })).toEqual({
        ok: false,
        error: "Room dimensions must be positive numbers.",
      });
    }
  });

  it("case 5: battery/count/weight fields are ignored — a form invalid for cabinet AND rack modes still validates for DC", () => {
    const form: FormState = {
      ...INITIAL_FORM,
      batteryWidth: "",
      batteryCount: "0",
      batteryWeightKg: "-5",
    };
    expect(validateDcDesignForm(form)).toEqual({
      ok: true,
      inputs: { roomLength: 5, roomWidth: 4, roomHeight: 3 },
    });
  });
});

describe("DC error strings (plan §7 cases 6–7)", () => {
  it("case 6: dcInfeasibilityMessage renders the §3 step-6 string byte-exact", () => {
    expect(
      dcInfeasibilityMessage(rec10775, { roomLength: 5, roomWidth: 4, roomHeight: 3 }),
    ).toBe(
      "DC enclosure slot 18.40 × 0.80 m does not fit a 5 × 4 m room — increase the room size.",
    );
  });

  it("case 7: NO_DC_PAYLOAD_ERROR byte-pin (em-dash U+2014 — Sprint 5 renders it, Sprint 6's browser spec asserts it)", () => {
    expect(NO_DC_PAYLOAD_ERROR).toBe(
      "No DC system to place — use Send to Design Studio in the DC System Configurator.",
    );
  });
});

describe("EBATT-709 — a price-on-request pick derives the priced twin's values", () => {
  it("case 8: deriveDcSpatialInputs and buildOptimizeBody match the priced twin's", () => {
    // The fixture is genuinely unpriced: no price key at either level.
    expect("priceOnRequest" in recUnpriced).toBe(true);
    for (const key of PICK_PRICE_KEYS) expect(recUnpriced).not.toHaveProperty(key);
    for (const key of SYSTEM_PRICE_KEYS) expect(recUnpriced.system).not.toHaveProperty(key);

    expect(deriveDcSpatialInputs(recUnpriced, probeRoom, "balanced")).toEqual(
      deriveDcSpatialInputs(rec12956, probeRoom, "balanced"),
    );
    expect(buildOptimizeBody(deriveDcSpatialInputs(recUnpriced, probeRoom, "balanced"))).toEqual(
      buildOptimizeBody(deriveDcSpatialInputs(rec12956, probeRoom, "balanced")),
    );
  });

  it("case 9: dcInfeasibilityMessage returns the priced twin's byte-exact string", () => {
    const room = { roomLength: 5, roomWidth: 4, roomHeight: 3 };
    expect(dcInfeasibilityMessage(rec10775Unpriced, room)).toBe(dcInfeasibilityMessage(rec10775, room));
    expect(dcInfeasibilityMessage(rec10775Unpriced, room)).toBe(
      "DC enclosure slot 18.40 × 0.80 m does not fit a 5 × 4 m room — increase the room size.",
    );
  });
});
