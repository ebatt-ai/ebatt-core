/**
 * EBATT-912 Sprint 5 — the acceptance suite for the LFP-1 engine path.
 *
 * Proves the eleven PRD headline cases through the real engine, the four
 * request refusals, the exact-key absence of `lithiumSizing` on non-lithium
 * results, and the saved-project pass-through (SPEC §5 Sprint 5).
 *
 * The engine defaults an omitted `designMargin` to 1.15 (engine-ieee485.ts:770);
 * only the route resolves 1.10 for lithium, so every "no margin sent" case here
 * passes `LITHIUM_DESIGN_MARGIN` explicitly. The route suite covers the
 * route-level default and its `source: "default"`.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import "server-only"`; MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import {
  hydrateIEEE485FromProject,
  type IEEE485Hydration,
} from "@/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "@/lib/project-context/types";
import type {
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

const LITHIUM_DESIGN_MARGIN = 1.1;

/** One DC load. `power` is KILOWATTS (the engine multiplies by 1000). */
function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

const ROW1: LoadStep[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const ROW2: LoadStep[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];
const ROW3: LoadStep[] = [dcLoad(1, 1.44, 0, 240)];
const ROW4: LoadStep[] = [dcLoad(1, 4.8, 0, 30)];
const ROW5: LoadStep[] = [dcLoad(1, 9.6, 0, 15)];
const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

function sizeLithium(
  loads: LoadStep[],
  systemVoltage: number,
  query: LithiumSizingQuery = {},
  temperature = 25,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "lithium",
    temperature,
    LITHIUM_DESIGN_MARGIN,
    systemVoltage,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    query,
  );
  expect(r, `engine returned null for lithium @ ${systemVoltage} V`).not.toBeNull();
  return r!;
}

interface AcceptanceCase {
  label: string;
  loads: LoadStep[];
  voltage: number;
  cells: number;
  temperature?: number;
  query?: LithiumSizingQuery;
  headline: number;
  governedBy: "ampere-hours" | "current" | "low-charge";
  racksRequired: number;
  racksInstalled: number;
  ratedAhOneDecimal: number;
}

const CASES: AcceptanceCase[] = [
  { label: "row-1", loads: ROW1, voltage: 48, cells: 15, headline: 483, governedBy: "ampere-hours", racksRequired: 5, racksInstalled: 6, ratedAhOneDecimal: 482.5 },
  { label: "row-2", loads: ROW2, voltage: 115.2, cells: 36, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4, ratedAhOneDecimal: 234.5 },
  { label: "row-3", loads: ROW3, voltage: 48, cells: 15, headline: 174, governedBy: "ampere-hours", racksRequired: 2, racksInstalled: 3, ratedAhOneDecimal: 173.7 },
  { label: "row-4", loads: ROW4, voltage: 48, cells: 15, headline: 110, governedBy: "current", racksRequired: 2, racksInstalled: 3, ratedAhOneDecimal: 110 },
  { label: "row-5", loads: ROW5, voltage: 48, cells: 15, headline: 220, governedBy: "current", racksRequired: 3, racksInstalled: 4, ratedAhOneDecimal: 220 },
  { label: "row-6", loads: ROW6, voltage: 115.2, cells: 36, headline: 330, governedBy: "current", racksRequired: 4, racksInstalled: 5, ratedAhOneDecimal: 330 },
  { label: "row-2-low-charge", loads: ROW2, voltage: 115.2, cells: 36, query: { lowChargeContinuousC: 0.3 }, headline: 290, governedBy: "low-charge", racksRequired: 3, racksInstalled: 4, ratedAhOneDecimal: 289.3 },
  { label: "row-2-5c-no-cold", loads: ROW2, voltage: 115.2, cells: 36, temperature: 5, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4, ratedAhOneDecimal: 234.5 },
  { label: "row-2-5c-70", loads: ROW2, voltage: 115.2, cells: 36, temperature: 5, query: { coldCapacityFraction: 0.7 }, headline: 335, governedBy: "ampere-hours", racksRequired: 4, racksInstalled: 5, ratedAhOneDecimal: 335 },
  { label: "row-2-5c-100", loads: ROW2, voltage: 115.2, cells: 36, temperature: 5, query: { coldCapacityFraction: 1 }, headline: 235, governedBy: "ampere-hours", racksRequired: 3, racksInstalled: 4, ratedAhOneDecimal: 234.5 },
  { label: "row-1-16cell", loads: ROW1, voltage: 51.2, cells: 16, headline: 453, governedBy: "ampere-hours", racksRequired: 5, racksInstalled: 6, ratedAhOneDecimal: 452.4 },
];

describe("LFP-1 acceptance — the eleven route/engine cases at margin 1.10", () => {
  it.each(CASES)(
    "$label -> $headline Ah ($ratedAhOneDecimal), $governedBy, racks $racksRequired / $racksInstalled",
    ({ loads, voltage, cells, temperature, query, headline, governedBy, racksRequired, racksInstalled, ratedAhOneDecimal }) => {
      const r = sizeLithium(loads, voltage, { ...query, cellsInSeries: cells }, temperature ?? 25);
      expect(r.designMargin).toBe(LITHIUM_DESIGN_MARGIN);
      expect(r.requiredCellCapacity).toBe(headline);
      const block = r.lithiumSizing!;
      expect(block.ratedAhOneDecimal).toBe(ratedAhOneDecimal);
      expect(block.governedBy).toBe(governedBy);
      expect(block.racks.racksRequired).toBe(racksRequired);
      expect(block.racks.racksInstalled).toBe(racksInstalled);
      expect(block.factors.designMargin.value).toBe(0.1);
    },
  );

  it("row-1 reports C-rate 0.083333 and row-6 0.75 on the required racks", () => {
    expect(sizeLithium(ROW1, 48, { cellsInSeries: 15 }).lithiumSizing!.racks.cRateOnRequiredRacks).toBeCloseTo(0.083333, 5);
    expect(sizeLithium(ROW6, 115.2, { cellsInSeries: 36 }).lithiumSizing!.racks.cRateOnRequiredRacks).toBe(0.75);
  });

  it("row-6 at margin 1.10 is sized by the current limit, not ampere-hours", () => {
    const block = sizeLithium(ROW6, 115.2, { cellsInSeries: 36 }).lithiumSizing!;
    expect(block.working.sizedBy).toBe("the current limit");
    expect(block.working.current).toBe("300.0 A x 1.10 / 1 C = 330.0 Ah");
  });

  it("row-2 carries the low-charge warning", () => {
    const r = sizeLithium(ROW2, 115.2, { cellsInSeries: 36 });
    expect(r.warnings.some((w) => w.startsWith("Low charge:"))).toBe(true);
  });

  it("applies the cold tri-state: both stamps with no figure, the current stamp with 70 % or 100 %", () => {
    const none = sizeLithium(ROW2, 115.2, { cellsInSeries: 36 }, 5);
    expect(none.lithiumSizing!.provisional).toBe(
      "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
    expect(none.lithiumSizing!.factors.coldCapacityFraction).toEqual({ value: 1, source: "default" });

    const seventy = sizeLithium(ROW2, 115.2, { cellsInSeries: 36, coldCapacityFraction: 0.7 }, 5);
    expect(seventy.lithiumSizing!.provisional).toBe("current rating not derated for temperature; continuous current rating not entered; 1 C assumed");
    expect(seventy.lithiumSizing!.factors.coldCapacityFraction).toEqual({ value: 0.7, source: "entered" });

    const hundred = sizeLithium(ROW2, 115.2, { cellsInSeries: 36, coldCapacityFraction: 1 }, 5);
    expect(hundred.lithiumSizing!.provisional).toBe("current rating not derated for temperature; continuous current rating not entered; 1 C assumed");
    expect(hundred.lithiumSizing!.factors.coldCapacityFraction).toEqual({ value: 1, source: "entered" });
  });
});

describe("LFP-1 acceptance — the four request refusals", () => {
  function refusal(payload: Record<string, unknown>): string[] {
    const parsed = ieee485InputSchema.safeParse(payload);
    expect(parsed.success, "payload was accepted but must be refused").toBe(false);
    if (parsed.success) throw new Error("unreachable");
    return parsed.error.issues.map((i) => i.path.join("."));
  }

  const LOAD = { id: 1, type: "dc", power: 2, current: 0, startTime: 0, endTime: 480, duration: 480, powerFactor: 1, inverterEfficiency: 1, description: "Load 1" };
  const base = { loads: [LOAD], temperature: 25, systemVoltage: 48 };

  it("refuses a lithium object on a VRLA body at path lithium", () => {
    expect(refusal({ ...base, batteryType: "vrla", lithium: { cellsInSeries: 15 } })).toContain("lithium");
  });

  it("refuses agingFactor beside lithium.endOfLifeFraction at path agingFactor", () => {
    expect(
      refusal({ ...base, batteryType: "lithium", agingFactor: 1.25, lithium: { endOfLifeFraction: 0.8 } }),
    ).toContain("agingFactor");
  });

  it("refuses a lithium temperature below the discharge floor at path temperature", () => {
    expect(refusal({ ...base, batteryType: "lithium", temperature: -25 })).toContain("temperature");
  });

  it("refuses minOperatingVoltage not above cableVoltageDrop at path minOperatingVoltage", () => {
    expect(
      refusal({ ...base, batteryType: "lithium", minOperatingVoltage: 2, cableVoltageDrop: 2 }),
    ).toContain("minOperatingVoltage");
  });
});

describe("LFP-1 acceptance — exact-key absence and the saved-result pass-through", () => {
  it("adds lithiumSizing to a lithium result and never to a VRLA result", () => {
    const lithium = sizeLithium(ROW6, 115.2, { cellsInSeries: 36 });
    expect("lithiumSizing" in lithium).toBe(true);
    const vrla = calculateIEEE485BatterySize(ROW6, "vrla", 25, 1.15, 115.2);
    expect(vrla).not.toBeNull();
    expect("lithiumSizing" in vrla!).toBe(false);
  });

  const DEFAULTS: IEEE485Hydration = {
    batteryType: "vrla",
    industry: "dataCenter",
    systemVoltage: "48",
    temperature: "25",
    designMargin: "1.15",
    loads: [],
  };

  function makeProject(overrides: Partial<ProjectContext> = {}): ProjectContext {
    return {
      chemistryPreference: null,
      application: null,
      systemVoltageV: null,
      temperatureRangeC: null,
      loadProfile: { presetId: null, steps: [] },
      backupTimeMinutes: null,
      ieee485Result: null,
      ...overrides,
    } as unknown as ProjectContext;
  }

  function stored(result: IEEE485Result): Record<string, unknown> {
    return JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
  }

  it("restores a saved lithium result with its lithiumSizing block intact", () => {
    const block = sizeLithium(ROW6, 115.2, { cellsInSeries: 36 }).lithiumSizing;
    const saved = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored(sizeLithium(ROW6, 115.2, { cellsInSeries: 36 })) }), DEFAULTS);
    expect(saved.savedResult).toBeDefined();
    expect(saved.savedResult!.lithiumSizing).toEqual(block);
  });

  it("restores a saved pre-L2 (VRLA) result with no block and no lithium key", () => {
    const vrla = calculateIEEE485BatterySize(ROW6, "vrla", 25, 1.15, 115.2)!;
    const saved = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored(vrla) }), DEFAULTS);
    expect(saved.savedResult).toBeDefined();
    expect("lithiumSizing" in saved.savedResult!).toBe(false);
    expect(saved.savedResult!.requiredCellCapacity).toBe(82);
  });
});
