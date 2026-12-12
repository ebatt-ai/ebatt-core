/**
 * EBATT-684 Sprint 4 (spec §4.8 cases 5–9): the Equipment form pre-fill from an escalated
 * snapshot's productRefs. Pure; fixed literals only.
 */
import { describe, expect, it } from "vitest";
import { equipmentPrefillFromDcResult } from "../dc-equipment-prefill";
import { INITIAL_EQUIPMENT_FORM } from "../equipment-mode";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

const MODULE_ID = "eltek-flatpack-s-48-1000-he";

const BATTERY_REF = {
  batteryId: "42",
  model: "SBS 200",
  manufacturer: "EnerSys",
  chemistry: "VRLA",
  nominalVoltageV: 12,
  capacityAh: 200,
  widthMm: 125,
  depthMm: 560,
  heightMm: 316,
};

function snapshot(opts: {
  voltage?: number;
  amps?: number;
  ah?: number;
  charger?: { componentId: string; voltageDc: number | null } | null;
  battery?: typeof BATTERY_REF | null;
  withRefs?: boolean;
} = {}): Record<string, unknown> {
  const pick = {
    system: {
      id: 684001,
      batteryVoltage: opts.voltage ?? 48,
      chargerAmps: opts.amps ?? 50,
      batteryCapacityAmpHours: opts.ah ?? 600,
    },
    systemVersion: 2,
  };
  return {
    requirement: {},
    cheapest: pick,
    smallest: null,
    candidateCount: 1,
    input: null,
    savedAt: "2026-11-10T08:00:00.000Z",
    choice: "cheapest",
    escalatedAt: "2026-11-10T08:00:00.000Z",
    ...(opts.withRefs === false
      ? {}
      : {
          productRefs: {
            charger: opts.charger === undefined ? { componentId: MODULE_ID, voltageDc: 48 } : opts.charger,
            battery: opts.battery ?? null,
          },
        }),
  };
}

const NO_SELECTED = { hasSelectedBattery: false };
const CHARGER_ONLY = {
  equipment: { ...INITIAL_EQUIPMENT_FORM, voltageDc: "48", moduleComponentId: MODULE_ID, rectificationKw: "2.4" },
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

/** The unpriced twin of a priced pick literal (test-only; fixtures stay per-file). */
function withoutPriceKeys(priced: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...(priced.system as Record<string, unknown>) };
  for (const key of SYSTEM_PRICE_KEYS) delete system[key];
  out.system = system;
  return out;
}

describe("EBATT-684 equipmentPrefillFromDcResult", () => {
  it("5: should pre-fill module, DC voltage and 2.4 kW from a 48 V / 50 A system, nothing else", () => {
    const prefill = equipmentPrefillFromDcResult(snapshot(), NO_SELECTED);
    expect(prefill).toEqual(CHARGER_ONLY);
    expect(Object.keys(prefill ?? {})).toEqual(["equipment"]);
    expect(equipmentPrefillFromDcResult(snapshot({ amps: 125 }), NO_SELECTED)?.equipment?.rectificationKw).toBe("6");
  });

  it("6: should return null for a voltage outside EQUIPMENT_VOLTAGES_DC, no charger ref or a contradicting charger voltage", () => {
    expect(equipmentPrefillFromDcResult(snapshot({ voltage: 36 }), NO_SELECTED)).toBeNull();
    expect(equipmentPrefillFromDcResult(snapshot({ charger: null }), NO_SELECTED)).toBeNull();
    expect(equipmentPrefillFromDcResult(snapshot({ withRefs: false }), NO_SELECTED)).toBeNull();
    expect(
      equipmentPrefillFromDcResult(snapshot({ charger: { componentId: "m-24", voltageDc: 24 } }), NO_SELECTED),
    ).toBeNull();
    expect(equipmentPrefillFromDcResult(null, NO_SELECTED)).toBeNull();
    expect(equipmentPrefillFromDcResult({ choice: "cheapest", cheapest: null }, NO_SELECTED)).toBeNull();
    // An unknown catalogue voltage does not contradict the system.
    expect(
      equipmentPrefillFromDcResult(snapshot({ charger: { componentId: MODULE_ID, voltageDc: null } }), NO_SELECTED),
    ).toEqual(CHARGER_ONLY);
  });

  it("7: should add the battery block for a 48 V / 600 Ah system with a 12 V / 200 Ah ref", () => {
    expect(equipmentPrefillFromDcResult(snapshot({ battery: BATTERY_REF }), NO_SELECTED)).toEqual({
      equipment: { ...CHARGER_ONLY.equipment, batteriesInCabinet: true, batteryChemistry: "VRLA" },
      batteryWidth: "125",
      batteryDepth: "560",
      batteryHeight: "316",
      batteryCount: "12",
      batteryNominalVoltage: "12",
      batteryVoltageSource: { kind: "catalog", catalogV: 12 },
      batteryId: "42",
      batteryModel: "SBS 200",
      batteryManufacturer: "EnerSys",
    });
  });

  it("8: should keep charger fields only for a non-integer series or a project-selected battery", () => {
    const fiveVolt = { ...BATTERY_REF, nominalVoltageV: 5 };
    expect(equipmentPrefillFromDcResult(snapshot({ battery: fiveVolt }), NO_SELECTED)).toEqual(CHARGER_ONLY);
    expect(
      equipmentPrefillFromDcResult(snapshot({ battery: BATTERY_REF }), { hasSelectedBattery: true }),
    ).toEqual(CHARGER_ONLY);
  });

  it("10: should pre-fill exactly as the priced twin when the held pick is price on request (EBATT-709 case 1)", () => {
    const priced = snapshot();
    const pricedPick = priced.cheapest as Record<string, unknown>;
    const pricedWithKeys = {
      ...pricedPick,
      estimatedLandedCost: 26280,
      landedCostCurrency: "USD",
      landedCostCurrencyConversion: 0.65,
      deliveryCostFactor: 1.05,
      priceIndicative: true,
      system: { ...(pricedPick.system as Record<string, unknown>), totalPrice: 38500, currencyType: "AUD" },
    };
    const unpriced = { ...priced, cheapest: withoutPriceKeys(pricedWithKeys) };

    expect(equipmentPrefillFromDcResult(unpriced, NO_SELECTED)).toEqual(CHARGER_ONLY);
    expect(equipmentPrefillFromDcResult(unpriced, NO_SELECTED)).toEqual(
      equipmentPrefillFromDcResult({ ...priced, cheapest: pricedWithKeys }, NO_SELECTED),
    );
  });

  it("9: should keep charger fields only above MAX_DESIGN_BATTERY_COUNT, and omit an unknown chemistry", () => {
    // 4 series × ceil(Ah / 1) strings: one string over the cap.
    const tooMany = snapshot({ battery: { ...BATTERY_REF, capacityAh: 1 }, ah: MAX_DESIGN_BATTERY_COUNT / 4 + 1 });
    expect(equipmentPrefillFromDcResult(tooMany, NO_SELECTED)).toEqual(CHARGER_ONLY);
    const zeroAh = snapshot({ battery: BATTERY_REF, ah: 0 });
    expect(equipmentPrefillFromDcResult(zeroAh, NO_SELECTED)).toEqual(CHARGER_ONLY);
    const nimh = equipmentPrefillFromDcResult(snapshot({ battery: { ...BATTERY_REF, chemistry: "NiMH" } }), NO_SELECTED);
    expect(nimh?.batteryCount).toBe("12");
    expect(nimh?.equipment?.batteriesInCabinet).toBe(true);
    expect(nimh?.equipment).not.toHaveProperty("batteryChemistry");
  });
});
