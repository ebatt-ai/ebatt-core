/**
 * EBATT-986 (#3251) — the result-level flags mean what their names say.
 *
 * `subHourFloorApplied` is the ENVELOPE tier only: a period whose `Kt` came
 * from a product's own measured datasheet curve sets the optional
 * `datasheetKtApplied` instead. The pre-EBATT-986 any-bound rollup is
 * recoverable as `subHourFloorApplied || datasheetKtApplied === true`, which
 * case 7 pins on every result built here.
 *
 * The NiCd datasheet rows are replayed from inputs copied verbatim from the
 * frozen fixture's `datasheet` rows (read only for the A6 history check); the fixture's
 * recorded `after.complianceNotes` arrays are HISTORY (EBATT-964 S5 replaced
 * the NiCd note block), so notes are checked by prefix membership only (A7).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, vi } from "vitest";

// `import 'server-only'` — MUST precede every subject import (precedent:
// ieee485-datasheet-precedence.test.ts:36-40).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  deriveDatasheetCurve,
  type DatasheetCurve,
} from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

const NICAD_FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-before-after.json",
);

interface NicadDatasheetSpec {
  id: string;
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  endOfDischargeVoltage: number;
  ratedAh: number;
  rates: Record<string, Record<string, number>>;
  loads: ReadonlyArray<{ power: number; startTime: number; endTime: number }>;
  after: { subHourFloorApplied: boolean };
}

const NICAD_DATASHEET_SPECS: readonly NicadDatasheetSpec[] = [
  {
    id: "nicd-ds-1v00-60min",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.0,
    ratedAh: 100,
    rates: { "1.0": { "60": 77.0, "180": 31.2, "300": 20.6 } },
    loads: [{ power: 0.5, startTime: 0, endTime: 60 }],
    after: { subHourFloorApplied: true },
  },
  {
    id: "nicd-ds-1v10-derating",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.1,
    ratedAh: 100,
    rates: { "1.1": { "60": 70.0, "180": 30.0, "300": 19.0 } },
    loads: [{ power: 0.5, startTime: 0, endTime: 300 }],
    after: { subHourFloorApplied: true },
  },
  {
    id: "nicd-ds-1v00-mixed",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.0,
    ratedAh: 100,
    rates: { "1.0": { "60": 75.0, "180": 32.0, "300": 21.0 } },
    loads: [
      { power: 0.2, startTime: 0, endTime: 60 },
      { power: 0.5, startTime: 60, endTime: 300 },
    ],
    after: { subHourFloorApplied: false },
  },
];

const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied:";
const ENVELOPE_NOTE_PREFIXES = [
  "Conservative envelope bound applied:",
  "Conservative VLA envelope bound applied:",
] as const;

/**
 * `after.subHourFloorApplied` as captured in the fixture (the old meaning,
 * #3251). Asserting the live value against it is the A6 history check.
 * The fixture is READ, never edited.
 */
function storedAfterFlag(id: string): boolean {
  const raw = JSON.parse(readFileSync(NICAD_FIXTURE_PATH, "utf8")) as {
    datasheet: Array<{ id: string; after: { subHourFloorApplied: boolean } }>;
  };
  const row = raw.datasheet.find((entry) => entry.id === id);
  if (row === undefined) throw new Error(`${id} is not in the NiCd fixture`);
  return row.after.subHourFloorApplied;
}

function datasheetLoads(spec: NicadDatasheetSpec): LoadStep[] {
  return spec.loads.map((load, index) => ({
    id: index + 1,
    type: "dc",
    power: load.power,
    current: 0,
    startTime: load.startTime,
    endTime: load.endTime,
    duration: load.endTime - load.startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${spec.id} load ${index + 1}`,
  }));
}

/** One live NiCd run, with or without the derived C.1 curve. */
function liveNicadRun(
  spec: NicadDatasheetSpec,
  curve?: DatasheetCurve,
): IEEE485Result {
  const live = calculateIEEE485BatterySize(
    datasheetLoads(spec),
    "nicad",
    spec.temperature,
    spec.designMargin,
    spec.systemVoltage,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  if (live === null) throw new Error(`engine returned null for ${spec.id}`);
  return live;
}

/** Derive the stored/tested curve for one measured case, or throw. */
function datasheetCurveOf(spec: NicadDatasheetSpec): DatasheetCurve {
  const derived = deriveDatasheetCurve(
    "nicad",
    spec.rates,
    spec.endOfDischargeVoltage,
    spec.ratedAh,
  );
  if (!derived.ok) {
    throw new Error(`${spec.id}: curve refused with ${derived.reason}: ${derived.detail}`);
  }
  return derived.curve;
}

/** One continuous DC load of `powerKw` held for `durationMinutes`. */
function makeLoad(durationMinutes: number, powerKw = 0.5): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / 48,
    startTime: 0,
    endTime: durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

/** VRLA sizing at 48 V, 25 °C, 1.15 design margin, `curve` as the 10th argument. */
function sizeVrla(loads: LoadStep[], curve?: DatasheetCurve): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "vrla",
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  expect(r, "engine returned null").not.toBeNull();
  return r!;
}

/**
 * Bound BELOW the shipped table at 120 min (0.7 < 0.908) → the datasheet tier
 * bites. Same hand-written literal as `ieee485-datasheet-precedence.test.ts`.
 */
const CURVE_BITES: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.6, 120: 0.7, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

function hasDatasheetNote(result: IEEE485Result): boolean {
  return result.complianceNotes.some((note) => note.startsWith(DATASHEET_NOTE_PREFIX));
}

function hasEnvelopeNote(result: IEEE485Result): boolean {
  return result.complianceNotes.some((note) =>
    ENVELOPE_NOTE_PREFIXES.some((prefix) => note.startsWith(prefix)),
  );
}

/** Case 7: the pre-EBATT-986 any-bound rollup is recoverable from the pair. */
function anyBoundOf(result: IEEE485Result): boolean {
  return result.subHourFloorApplied || result.datasheetKtApplied === true;
}

describe("EBATT-986 — subHourFloorApplied reports the envelope tier only", () => {
  it("case 1: nicd-ds-1v10-derating with its curve reports the datasheet tier, not the envelope", () => {
    const spec = NICAD_DATASHEET_SPECS[1];
    const r = liveNicadRun(spec, datasheetCurveOf(spec));
    expect(r.requiredCellCapacity).toBe(76);
    expect(r.worstCaseKt).toBeCloseTo(0.95, 10);
    expect(r.periods.some((p) => p.ktFloorApplied)).toBe(true);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.datasheetKtApplied).toBe(true);
    expect(hasDatasheetNote(r)).toBe(true);
    expect(hasEnvelopeNote(r)).toBe(false);
    // A6 history check: the fixture recorded the OLD any-bound meaning.
    expect(storedAfterFlag(spec.id)).toBe(true);
  });

  it("case 2: nicd-ds-1v00-60min with its curve keeps 19 Ah / 0.77 and reports the datasheet tier", () => {
    const spec = NICAD_DATASHEET_SPECS[0];
    const r = liveNicadRun(spec, datasheetCurveOf(spec));
    expect(r.requiredCellCapacity).toBe(19);
    expect(r.worstCaseKt).toBeCloseTo(0.77, 10);
    expect(r.periods.some((p) => p.ktFloorApplied)).toBe(true);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.datasheetKtApplied).toBe(true);
    expect(storedAfterFlag(spec.id)).toBe(true);
  });

  it("case 3: nicd-ds-1v00-mixed never takes a bound, so neither result flag is present", () => {
    const spec = NICAD_DATASHEET_SPECS[2];
    const r = liveNicadRun(spec, datasheetCurveOf(spec));
    expect(r.requiredCellCapacity).toBe(64);
    expect(r.worstCaseKt).toBeCloseTo(0.985, 10);
    expect(r.periods.some((p) => p.ktFloorApplied)).toBe(false);
    expect(r.subHourFloorApplied).toBe(false);
    expect("datasheetKtApplied" in r).toBe(false);
    expect(storedAfterFlag(spec.id)).toBe(false);
  });

  it("case 4: the same three cases without a curve keep the table values and neither flag", () => {
    const expectations = [
      { index: 1, capacity: 73, kt: 0.995 },
      { index: 0, capacity: 17, kt: 0.88 },
      { index: 2, capacity: 64, kt: 0.985 },
    ] as const;
    for (const expected of expectations) {
      const r = liveNicadRun(NICAD_DATASHEET_SPECS[expected.index]);
      expect(r.requiredCellCapacity, NICAD_DATASHEET_SPECS[expected.index].id).toBe(
        expected.capacity,
      );
      expect(r.worstCaseKt, NICAD_DATASHEET_SPECS[expected.index].id).toBeCloseTo(
        expected.kt,
        10,
      );
      expect(r.subHourFloorApplied, NICAD_DATASHEET_SPECS[expected.index].id).toBe(false);
      expect(
        "datasheetKtApplied" in r,
        NICAD_DATASHEET_SPECS[expected.index].id,
      ).toBe(false);
    }
  });

  it("case 5: a VRLA 120-minute period with a biting curve is datasheet-governed, not envelope", () => {
    const r = sizeVrla([makeLoad(120)], CURVE_BITES);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.datasheetKtApplied).toBe(true);
    expect(hasDatasheetNote(r)).toBe(true);
    expect(hasEnvelopeNote(r)).toBe(false);
  });

  it("case 6: the VRLA envelope and table tiers are unchanged and carry no datasheet key", () => {
    const cases = [
      { minutes: 30, capacity: 26, kt: 0.2955, flag: true },
      { minutes: 200, capacity: 62, kt: 0.8141413, flag: true },
      { minutes: 480, capacity: 120, kt: 1.0, flag: false },
    ] as const;
    for (const expected of cases) {
      const r = sizeVrla([makeLoad(expected.minutes)]);
      expect(r.requiredCellCapacity, `${expected.minutes} min`).toBe(expected.capacity);
      expect(r.worstCaseKt, `${expected.minutes} min`).toBeCloseTo(expected.kt, 7);
      expect(r.subHourFloorApplied, `${expected.minutes} min`).toBe(expected.flag);
      expect("datasheetKtApplied" in r, `${expected.minutes} min`).toBe(false);
    }
  });

  it("case 7: the pair still reconstructs the pre-EBATT-986 any-bound rollup", () => {
    const results: IEEE485Result[] = [
      ...NICAD_DATASHEET_SPECS.map((spec) => liveNicadRun(spec, datasheetCurveOf(spec))),
      ...NICAD_DATASHEET_SPECS.map((spec) => liveNicadRun(spec)),
      sizeVrla([makeLoad(120)], CURVE_BITES),
      sizeVrla([makeLoad(30)]),
      sizeVrla([makeLoad(200)]),
      sizeVrla([makeLoad(480)]),
    ];
    for (const r of results) {
      expect(anyBoundOf(r)).toBe(r.periods.some((p) => p.ktFloorApplied));
    }
  });

  it("case 8: a datasheet-governed result adds exactly one key to the 28-key production shape", () => {
    const tableResult = sizeVrla([makeLoad(480)]);
    const datasheetSpec = NICAD_DATASHEET_SPECS[1];
    const datasheetResult = liveNicadRun(
      datasheetSpec,
      datasheetCurveOf(datasheetSpec),
    );
    expect(Object.keys(tableResult)).toHaveLength(28);
    expect("datasheetKtApplied" in tableResult).toBe(false);
    expect(Object.keys(datasheetResult).sort()).toEqual(
      [...Object.keys(tableResult), "datasheetKtApplied"].sort(),
    );
  });
});
