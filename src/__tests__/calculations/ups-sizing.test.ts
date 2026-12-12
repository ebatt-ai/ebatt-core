/**
 * EBATT-943 Sprint 3 — the UPS-1 sizing method (SPEC §5 S3 cases 1-8).
 *
 * `sizing.ts` imports `server-only`, which throws outside a react-server
 * condition. The mock MUST precede the subject imports.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sizeUpsDuty, UpsSizingInputError } from "@/lib/calculations/server/ups/sizing";
import type { BatteryModuleTableRow } from "@/lib/batteries/lithium-module-schemas";
import type { UpsSizingInput } from "@/lib/calculations/shared/ups-schema";
import type { UpsDischargeWindow } from "@/lib/calculations/shared/ups-sizing-types";

const row = (over: Partial<BatteryModuleTableRow> = {}): BatteryModuleTableRow => ({
  kind: "CP",
  end_voltage_v: 46,
  duration_minutes: 120,
  value: 2400,
  temperature_c: 25,
  life_basis: "BOL",
  ...over,
});

const input = (over: Partial<UpsSizingInput> = {}): UpsSizingInput => ({
  batteryId: 1,
  loadKw: 6,
  durationMinutes: 120,
  endVoltageV: 46,
  temperature: 25,
  ...over,
});

const NO_WINDOW: UpsDischargeWindow = { minC: null, maxC: null };

const EOL_FRAGMENT =
  "end-of-life power estimated from the beginning-of-life table and the end-of-life fraction";

describe("sizeUpsDuty", () => {
  it("case 1: sizes a 6 kW / 2 h / 46 V duty against a 2400 W row to 4 modules", () => {
    const result = sizeUpsDuty(input(), [row()], NO_WINDOW);
    expect(result.modules).toBe(4);
    expect(result.modulePowerAtEndOfLifeW).toBe(1920);
    expect(result.factors).toEqual({
      designMargin: { value: 1.1, source: "default" },
      endOfLifeFraction: { value: 0.8, source: "default" },
    });
    expect(result.tableEntry).toEqual({
      durationMinutes: 120,
      endVoltageV: 46,
      valueW: 2400,
      temperatureC: 25,
      lifeBasis: "BOL",
    });
    expect(result.temperatureBasis).toEqual({
      designTemperatureC: 25,
      tableTemperatureC: 25,
      dischargeWindowMinC: null,
      dischargeWindowMaxC: null,
      windowCheck: "not-checked",
    });
    expect(result.provisional).toBe(`provisional: ${EOL_FRAGMENT}`);
  });

  it("case 2: an entered design margin of 1.2 stays 4 modules and is marked entered", () => {
    const result = sizeUpsDuty(input({ designMargin: 1.2 }), [row()], NO_WINDOW);
    expect(result.modules).toBe(4);
    expect(result.factors.designMargin).toEqual({ value: 1.2, source: "entered" });
  });

  it("case 3: an entered end-of-life fraction of 0.9 halves the count vs the default", () => {
    const result = sizeUpsDuty(
      input({ loadKw: 7, endOfLifeFraction: 0.9 }),
      [row()],
      NO_WINDOW,
    );
    expect(result.modules).toBe(4);
    expect(result.modulePowerAtEndOfLifeW).toBe(2160);
    expect(result.factors.endOfLifeFraction).toEqual({ value: 0.9, source: "entered" });
    const withDefault = sizeUpsDuty(input({ loadKw: 7 }), [row()], NO_WINDOW);
    expect(withDefault.modules).toBe(5);
  });

  it("case 4: an exact multiple of the end-of-life power is 2 modules, not 3", () => {
    const result = sizeUpsDuty(
      input({ loadKw: 3.84, designMargin: 1.0 }),
      [row()],
      NO_WINDOW,
    );
    expect(result.modules).toBe(2);
  });

  it("case 5: 10 °C and 35 °C add their stamp; 20 °C and 30 °C add neither", () => {
    const cold = sizeUpsDuty(input({ temperature: 10 }), [row()], NO_WINDOW);
    expect(cold.provisional).toBe(
      `provisional: 25 °C table used at 10 °C; no cold derate applied; ${EOL_FRAGMENT}`,
    );
    const hot = sizeUpsDuty(input({ temperature: 35 }), [row()], NO_WINDOW);
    expect(hot.provisional).toBe(
      `provisional: 25 °C table used at 35 °C; no hot derate applied; ${EOL_FRAGMENT}`,
    );
    const plainLow = sizeUpsDuty(input({ temperature: 20 }), [row()], NO_WINDOW);
    expect(plainLow.provisional).toBe(`provisional: ${EOL_FRAGMENT}`);
    const plainHigh = sizeUpsDuty(input({ temperature: 30 }), [row()], NO_WINDOW);
    expect(plainHigh.provisional).toBe(`provisional: ${EOL_FRAGMENT}`);
  });

  it("case 6: a stored -10/55 °C window refuses 56 °C and -11 °C", () => {
    const window: UpsDischargeWindow = { minC: -10, maxC: 55 };
    expect(() => sizeUpsDuty(input({ temperature: 56 }), [row()], window)).toThrowError(
      new UpsSizingInputError(
        "design temperature 56 °C is above the maximum discharge temperature 55 °C",
      ),
    );
    expect(() => sizeUpsDuty(input({ temperature: -11 }), [row()], window)).toThrowError(
      new UpsSizingInputError(
        "design temperature -11 °C is below the minimum discharge temperature -10 °C",
      ),
    );
  });

  it("case 7: a window with a null bound reports not-checked; a full window reports ok", () => {
    const halfWindow = sizeUpsDuty(
      input({ temperature: 10 }),
      [row()],
      { minC: null, maxC: 55 },
    );
    expect(halfWindow.temperatureBasis.windowCheck).toBe("not-checked");
    expect(halfWindow.provisional).toContain("no cold derate applied");

    const fullWindow = sizeUpsDuty(
      input({ temperature: 25 }),
      [row()],
      { minC: -10, maxC: 55 },
    );
    expect(fullWindow.temperatureBasis.windowCheck).toBe("ok");
  });

  it("case 8: every result carries exactly one provisional prefix and the end-of-life tail", () => {
    const result = sizeUpsDuty(input(), [row()], NO_WINDOW);
    expect(result.provisional.startsWith("provisional: ")).toBe(true);
    expect(result.provisional.match(/provisional: /g)).toHaveLength(1);
    expect(result.provisional.endsWith(EOL_FRAGMENT)).toBe(true);
  });

  it("refuses an out-of-window temperature before it looks up the CP table", () => {
    expect(() =>
      sizeUpsDuty(input({ temperature: 56 }), [], { minC: -10, maxC: 55 }),
    ).toThrowError(
      new UpsSizingInputError(
        "design temperature 56 °C is above the maximum discharge temperature 55 °C",
      ),
    );
  });
});
