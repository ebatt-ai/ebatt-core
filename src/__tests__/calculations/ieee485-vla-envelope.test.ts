/**
 * EBATT-804 Sprint 4 — `vla` is floored and routed to its OWN OPzS envelope.
 *
 * Cases 1–4 and 6 of SPEC §5 Sprint 3, amendment 8, and the §8.A prefix pins.
 * The wiring under test is two production edits: `FLOORED_CHEMISTRIES` gains
 * `"vla"` and `resolveKtAt` branches on `batteryType === "vla"` to
 * `resolveVlaEnvelopeKt`. Every expected number is hand-written from the
 * committed `OPZS_ENVELOPE` / `VLA_CONSERVATIVE_CURVE` cells, never generated
 * from the engine under test.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

// The engine, the floor table and the envelope resolver all `import
// "server-only"`, which throws outside a react-server condition. MUST precede
// every subject import.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  getKtFactor,
} from "@/lib/calculations/server/engine-ieee485";
import {
  FLOORED_CHEMISTRIES,
  SUB_HOUR_CAPACITY_FRACTION_FLOOR,
  SUB_HOUR_FLOOR_NOTE,
} from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import {
  AGGREGATE_CONSERVATIVE_CURVE,
  CLASS_DEGRADE_NOTE,
  VLA_CONSERVATIVE_CURVE,
  VLA_ENVELOPE_NOTE,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import { DATASHEET_KT_NOTE } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { ClassResolutionBasis } from "@/lib/calculations/shared/class-resolution";
import type {
  IEEE485BatteryType,
  LoadStep,
} from "@/lib/calculations/shared/types";

/** One continuous 500 W DC load — the single-DC-load idiom of this suite family. */
function makeLoad(durationMinutes: number): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

function size(
  chemistry: IEEE485BatteryType,
  durationMinutes: number,
  opts: {
    curve?: DatasheetCurve;
    basis?: ClassResolutionBasis;
  } = {},
) {
  const r = calculateIEEE485BatterySize(
    [makeLoad(durationMinutes)],
    chemistry,
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    opts.basis ?? "no-model",
    opts.curve,
  );
  expect(r, `engine returned null for ${chemistry} @ ${durationMinutes} min`).not.toBeNull();
  return r!;
}

/**
 * Measured 30-minute fraction 0.294 — the `2TS030150` datasheet Kt derived in
 * the plan from the committed CSV (`(90.8·30)/(19.3·480)`), strictly below the
 * VLA table cell at 30 min, so `capNotLift` lets the datasheet tier govern.
 */
const VLA_DATASHEET_CURVE: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 5: 0.1, 30: 0.294, 480: 1.0 },
  measuredRange: { minMinutes: 5, maxMinutes: 480 },
  pointCount: 3,
};

describe("EBATT-804 case 1 — getKtFactor routes vla to the OPzS curve, never the VRLA aggregate", () => {
  it("uses the VLA envelope at 30 min, below the shipped vla table cell", () => {
    expect(getKtFactor("vla", 30)).toBeCloseTo(0.20435119047619046, 12);
    expect(getKtFactor("vla", 30)).toBeCloseTo(VLA_CONSERVATIVE_CURVE[30], 12);
    expect(getKtFactor("vla", 30)).toBeLessThan(CAPACITY_RATING_FACTORS.vla[30]);
    expect(getKtFactor("vla", 30)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[30]);
  });

  it("uses the VLA envelope at 60 min (0.3468…), never the VRLA 0.4879", () => {
    expect(getKtFactor("vla", 60)).toBeCloseTo(0.3468333333333333, 12);
    expect(getKtFactor("vla", 60)).toBeCloseTo(VLA_CONSERVATIVE_CURVE[60], 12);
    expect(getKtFactor("vla", 60)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[60]);
    expect(AGGREGATE_CONSERVATIVE_CURVE[60]).toBe(0.4879);
  });
});

describe("EBATT-804 case 2 — a VLA envelope-governed period is disclosed as VLA", () => {
  it("carries VLA_ENVELOPE_NOTE, subHourFloorApplied, and never SUB_HOUR_FLOOR_NOTE", () => {
    const r = size("vla", 30);
    expect(r.complianceNotes).toContain(VLA_ENVELOPE_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.subHourFloorApplied).toBe(true);
  });
});

describe("EBATT-804 case 3 — the VRLA control is unchanged", () => {
  it("a vrla 30-min period still carries SUB_HOUR_FLOOR_NOTE", () => {
    const r = size("vrla", 30);
    expect(r.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes).not.toContain(VLA_ENVELOPE_NOTE);
  });
});

describe("EBATT-804 case 4 — a datasheet-governed VLA period is not envelope-governed", () => {
  it("carries DATASHEET_KT_NOTE and never VLA_ENVELOPE_NOTE", () => {
    const r = size("vla", 30, { curve: VLA_DATASHEET_CURVE });
    expect(r.complianceNotes).toContain(DATASHEET_KT_NOTE);
    expect(r.complianceNotes).not.toContain(VLA_ENVELOPE_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.worstCaseKt).toBeCloseTo(0.294, 12);
  });
});

describe("EBATT-804 amendment 8 — CLASS_DEGRADE_NOTE is false for VLA", () => {
  it("a VLA degraded-basis call carries VLA_ENVELOPE_NOTE and not CLASS_DEGRADE_NOTE", () => {
    const r = size("vla", 30, { basis: "degraded-no-match" });
    expect(r.complianceNotes).toContain(VLA_ENVELOPE_NOTE);
    expect(r.complianceNotes).not.toContain(CLASS_DEGRADE_NOTE);
  });

  it("the VRLA control still carries both SUB_HOUR_FLOOR_NOTE and CLASS_DEGRADE_NOTE", () => {
    const r = size("vrla", 30, { basis: "degraded-no-match" });
    expect(r.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes).toContain(CLASS_DEGRADE_NOTE);
  });
});

describe("EBATT-804 case 6 — the chemistry gate and the retired table", () => {
  it("floors exactly vrla and vla; the retired floor table stays vrla-only", () => {
    expect(FLOORED_CHEMISTRIES).toEqual(["vrla", "vla"]);
    expect(Object.keys(SUB_HOUR_CAPACITY_FRACTION_FLOOR)).toEqual(["vrla"]);
  });
});

describe("EBATT-804 case 7 — the §8.A probe mirrors the three note literals", () => {
  const PROBE_PATH = "scripts/verify-opzs-sizing.ts";

  it("the three note prefixes are what the engine emits, and the probe carries them", () => {
    expect(VLA_ENVELOPE_NOTE.startsWith("Conservative VLA envelope bound applied")).toBe(true);
    expect(SUB_HOUR_FLOOR_NOTE.startsWith("Conservative envelope bound applied: for VRLA")).toBe(true);
    expect(DATASHEET_KT_NOTE.startsWith("Cell-specific datasheet factor applied")).toBe(true);

    // The probe cannot import these server-only modules, so it carries literals.
    // Pin the duplicate against the constants rather than trusting them to agree.
    const probe = readFileSync(PROBE_PATH, "utf8");
    expect(probe).toContain('"Conservative VLA envelope bound applied"');
    expect(probe).toContain('"Conservative envelope bound applied: for VRLA"');
    expect(probe).toContain('"Cell-specific datasheet factor applied"');
  });
});
