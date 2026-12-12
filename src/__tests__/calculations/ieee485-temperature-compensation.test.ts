/**
 * EBATT-787 (#829) Sprint 1 — ADR-019 (b.2) charge-voltage temperature compensation.
 *
 * The shared module's arithmetic and chemistry scope, and the engine's new
 * `chargeVoltageCompensation` key plus its cold-equalize warning. Ruling G item 3:
 * compensation is reported and never fed back into `cellsInSeries`, so every case
 * that runs the engine also pins the cell count.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede every subject import.
// Precedent: ieee485-rating-basis.test.ts:17-20.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { REFERENCE_CELSIUS } from "@/lib/calculations/server/tables/temperature-correction-table";
import {
  COLD_EQUALIZE_WARNING_PREFIX,
  TEMPERATURE_REFERENCE_C,
  compensateVpc,
  evaluateChargeVoltageCompensation,
  type ChargeVoltageCompensation,
} from "@/lib/calculations/shared/temperature-compensation";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";
import { getAllTemplates } from "@/lib/project-documents/templates";

const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;
const EODV = 1.85;
const EQUALIZE_VPC = 2.35;
const MAX_CHARGE_V = 56.4;
const COLD_C = 5;
/** The 480-min 0.5 kW production case; ieee485-characterization.test.ts pins it at 120 Ah. */
const CHARACTERIZED_CAPACITY_AH = 120;
const CHARACTERIZED_CELLS = 24;

const PRODUCTION_LOAD: LoadStep = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: (0.5 * 1000) / SYSTEM_VOLTAGE, // display-only; engine recomputes
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "Continuous load (full autonomy)",
};

const EQUALIZE_INPUTS: RawVoltageWindowFields = {
  endOfDischargeVoltage: EODV,
  equalizeVoltage: EQUALIZE_VPC,
  maxChargeVoltage: MAX_CHARGE_V,
};

function size(
  temperature: number,
  voltageInputs?: RawVoltageWindowFields,
  batteryType: IEEE485BatteryType = "vrla",
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    [PRODUCTION_LOAD],
    batteryType,
    temperature,
    DESIGN_MARGIN,
    SYSTEM_VOLTAGE,
    undefined,
    voltageInputs,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

/** Narrows to the compensated arm, failing the test on the other one. */
function compensated(
  c: ChargeVoltageCompensation | undefined,
): Extract<ChargeVoltageCompensation, { kind: "compensated" }> {
  if (c?.kind !== "compensated") {
    expect.fail(`expected kind "compensated", got ${String(c?.kind)}`);
  }
  return c;
}

const isColdWarning = (w: string): boolean => w.startsWith(COLD_EQUALIZE_WARNING_PREFIX);

describe("EBATT-787 — compensation arithmetic", () => {
  it("case 1: compensates at -3 mV/cell/°C from 25 °C, to 1 mV/cell", () => {
    expect(compensateVpc(2.25, 5)).toBe(2.31);
    expect(compensateVpc(2.25, 25)).toBe(2.25);
    expect(compensateVpc(2.25, 40)).toBe(2.205);
    expect(compensateVpc(2.35, 5)).toBe(2.41);
    // Beyond the spec: the sign holds below 0 °C as well.
    expect(compensateVpc(2.35, -20)).toBe(2.485);
  });

  it("case 2: the reference mirrors the server REFERENCE_CELSIUS", () => {
    expect(TEMPERATURE_REFERENCE_C).toBe(REFERENCE_CELSIUS);
  });

  it("case 3: lead-acid with no window reports float only", () => {
    const vrla = compensated(
      evaluateChargeVoltageCompensation({ batteryType: "vrla", temperatureC: COLD_C, window: null }),
    );
    expect(vrla).toEqual({
      kind: "compensated",
      temperatureC: COLD_C,
      referenceTemperatureC: 25,
      tempcoVPerCellPerC: -0.003,
      floatVpcAtReference: 2.25,
      floatVpc: 2.31,
      equalizeVpcAtReference: null,
      equalizeVpc: null,
      upperBoundAtTemperature: null,
    });
    const vla = compensated(
      evaluateChargeVoltageCompensation({ batteryType: "vla", temperatureC: COLD_C, window: null }),
    );
    expect(vla.floatVpcAtReference).toBe(2.25);
    expect(vla.floatVpc).toBe(2.31);
  });

  it("case 4: NiCd and LiFePO4 are not modelled, with a reason that names no IEEE clause", () => {
    const nicad = evaluateChargeVoltageCompensation({
      batteryType: "nicad",
      temperatureC: COLD_C,
      window: null,
    });
    const lithium = evaluateChargeVoltageCompensation({
      batteryType: "lithium",
      temperatureC: COLD_C,
      window: null,
    });
    if (nicad.kind !== "not-modelled" || lithium.kind !== "not-modelled") {
      expect.fail(`expected not-modelled, got ${nicad.kind} / ${lithium.kind}`);
    }
    expect(nicad.temperatureC).toBe(COLD_C);
    expect(nicad.reason).toContain("ADR-019 (b.3)");
    expect(lithium.reason).toContain("not boosted");
    expect(nicad.reason).not.toContain("IEEE");
    expect(lithium.reason).not.toContain("IEEE");
  });
});

describe("EBATT-787 — engine result", () => {
  it("case 5: capacity is corrected at the temperature, the cell count is not moved", () => {
    const cold = size(COLD_C, { endOfDischargeVoltage: EODV });
    const ref = size(25, { endOfDischargeVoltage: EODV });

    expect(cold.cellsInSeries).toBe(CHARACTERIZED_CELLS);
    expect(ref.cellsInSeries).toBe(CHARACTERIZED_CELLS);
    expect(cold.temperatureFactor).toBeGreaterThan(1);
    expect(ref.temperatureFactor).toBe(1);
    // Equals the characterization figure: EODV does not reach the capacity arithmetic.
    expect(ref.requiredCellCapacity).toBe(CHARACTERIZED_CAPACITY_AH);
    expect(cold.requiredCellCapacity).toBeGreaterThan(ref.requiredCellCapacity);
    expect(compensated(cold.chargeVoltageCompensation).floatVpc).toBe(2.31);
    expect(compensated(ref.chargeVoltageCompensation).floatVpc).toBe(2.25);
  });

  it("case 6: a cold equalize above the maximum is reported and warned, cells unchanged", () => {
    const ref = size(25, EQUALIZE_INPUTS);
    expect(ref.cellsInSeries).toBe(CHARACTERIZED_CELLS);
    expect(compensated(ref.chargeVoltageCompensation).upperBoundAtTemperature?.satisfied).toBe(true);
    expect(ref.warnings.some(isColdWarning)).toBe(false);

    const cold = size(COLD_C, EQUALIZE_INPUTS);
    const c = compensated(cold.chargeVoltageCompensation);
    expect(cold.cellsInSeries).toBe(CHARACTERIZED_CELLS);
    expect(c.equalizeVpcAtReference).toBe(EQUALIZE_VPC);
    expect(c.equalizeVpc).toBe(2.41);
    expect(c.upperBoundAtTemperature).toMatchObject({
      satisfied: false,
      stringVoltage: 57.84,
      limitVoltage: MAX_CHARGE_V,
      marginVolts: -1.44,
    });
    // The reference-temperature check in the window is unchanged.
    expect(cold.voltageWindow?.upperBound?.satisfied).toBe(true);
    const last = cold.warnings.at(-1) ?? "";
    expect(isColdWarning(last)).toBe(true);
    expect(last).toContain("57.84 V");
  });

  it("case 7: the cold warning appends after every earlier warning, in order", () => {
    const cold = size(COLD_C, EQUALIZE_INPUTS);
    const withoutCold = cold.warnings.filter((w) => !isColdWarning(w));
    // Exactly one entry removed, and it is the last.
    expect(withoutCold).toHaveLength(cold.warnings.length - 1);
    // PREFIX equality, in order — never `arrayContaining`, which would pass on a
    // reordering (precedent ieee485-cell-count-rebase.test.ts:265-266).
    expect(cold.warnings.slice(0, cold.warnings.length - 1)).toEqual(withoutCold);
  });

  it("case 8: across -20..40 °C the cell count holds and the bound fails only below 25 °C", () => {
    const sweep = [-20, 0, 5, 25, 40].map((t) => {
      const r = size(t, EQUALIZE_INPUTS);
      return {
        t,
        cells: r.cellsInSeries,
        satisfied: compensated(r.chargeVoltageCompensation).upperBoundAtTemperature?.satisfied,
      };
    });
    expect(sweep).toEqual([
      { t: -20, cells: 24, satisfied: false },
      { t: 0, cells: 24, satisfied: false },
      { t: 5, cells: 24, satisfied: false },
      { t: 25, cells: 24, satisfied: true },
      { t: 40, cells: 24, satisfied: true },
    ]);
  });

  it("case 9: lead-acid and nicad still emit the key last; lithium emits lithiumSizing instead", () => {
    // That notes and every other pre-existing value are unchanged is proved by the
    // A2 corpus replay in ieee485-rating-basis.test.ts. The A2 corpus sweeps −40 to
    // 40 °C for vrla only; its vla, nicad and lithium entries are at 25 °C.
    const expected: Record<IEEE485BatteryType, ChargeVoltageCompensation["kind"]> = {
      vrla: "compensated",
      vla: "compensated",
      nicad: "not-modelled",
      lithium: "not-modelled",
    };
    for (const [batteryType, kind] of Object.entries(expected)) {
      const r = size(25, undefined, batteryType as IEEE485BatteryType);
      // EBATT-912 Sprint 3: lithium leaves the section method, so it carries no
      // charge-voltage compensation at all; the LFP-1 block is its last key.
      if (batteryType === "lithium") {
        expect(Object.keys(r).at(-1), batteryType).toBe("lithiumSizing");
        expect("chargeVoltageCompensation" in r, batteryType).toBe(false);
        continue;
      }
      expect(Object.keys(r).at(-1), batteryType).toBe("chargeVoltageCompensation");
      expect(r.chargeVoltageCompensation?.kind, batteryType).toBe(kind);
    }
  });
});

describe("EBATT-787 — Claim ↔ Effect: project template 'Temp. Compensation'", () => {
  it("case 10: each template's temperatureCompensation equals what the engine does", () => {
    const templates = getAllTemplates();
    expect(new Set(templates.map((t) => t.templateType))).toEqual(
      new Set(["substation", "data_center", "telecom_ups", "renewable", "general"]),
    );
    const CHEMISTRY: Record<string, IEEE485BatteryType> = { VRLA: "vrla", LiFePO4: "lithium" };
    for (const t of templates) {
      const chemistry = String(t.defaults.preferredChemistry);
      const batteryType = CHEMISTRY[chemistry];
      if (batteryType === undefined) {
        expect.fail(`template ${t.templateType}: unmapped preferredChemistry ${chemistry}`);
      }
      const engineCompensates =
        evaluateChargeVoltageCompensation({ batteryType, temperatureC: 25, window: null }).kind ===
        "compensated";
      expect(t.defaults.temperatureCompensation, t.templateType).toBe(engineCompensates);
    }
  });
});
