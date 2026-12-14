/**
 * EBATT-724 (MT_DV_S8; OD-39, DV-3, DV-13) — the IEEE 485 rating basis.
 *
 * Sprint 1: the derivation module's anchors and branches, the engine's new
 * `capacityRatingBasis` key, and the A2 corpus replay that proves every
 * pre-existing key is byte-identical to the snapshot captured from the
 * unedited engine (`fixtures/ieee485-rating-basis-main.json`).
 *
 * The snapshot is NEVER regenerated in this spec: a red replay entry is an
 * engine regression or a capture defect to report, not a fixture to refresh.
 */
import { readFileSync } from "node:fs";

import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede every subject import.
// Precedent: ieee485-datasheet-precedence.test.ts:34-40.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
} from "@/lib/calculations/server/engine-ieee485";
import {
  deriveCapacityRatingBasis,
  ratingAnchorMinutes,
  type RatingBasisInputs,
} from "@/lib/calculations/server/ieee485-rating-basis";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { REFERENCE_CELSIUS } from "@/lib/calculations/server/tables/temperature-correction-table";
import { resolveDesignMargin } from "@/lib/calculations/shared/lithium-defaults";
import {
  NICAD_CONSTANT_POTENTIAL_NOTE,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_RATING_BASIS_TEMP_C,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from "@/lib/calculations/shared/nicad-method";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import { DATASHEET_ANCHOR_MINUTES } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import {
  ENVELOPE_BAND_MAX_MINUTES,
  VLA_ENVELOPE_NOTE,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import type { KtTier } from "@/lib/calculations/shared/sizing-provenance";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";

const CHEMISTRIES: readonly IEEE485BatteryType[] = [
  "vrla",
  "vla",
  "lithium",
  "nicad",
];

const PRODUCTION_LOAD: LoadStep = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "Continuous load (full autonomy)",
};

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

/** The EBATT-455 measured shape, at the 1.85 V the curve names. */
const CURVE_BITES_AT_185: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.6, 120: 0.85, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

function sizeProductionCase(): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    [PRODUCTION_LOAD],
    "vrla",
    25,
    1.15,
    48,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

function withVoltage(
  voltageInputs: RawVoltageWindowFields,
  loads: LoadStep[] = [PRODUCTION_LOAD],
  batteryType: IEEE485BatteryType = "vrla",
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    batteryType,
    25,
    1.15,
    48,
    undefined,
    voltageInputs,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

function withCurve(
  loads: LoadStep[],
  curve: DatasheetCurve,
  voltageInputs?: RawVoltageWindowFields,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "vrla",
    25,
    1.15,
    48,
    undefined,
    voltageInputs,
    undefined,
    "no-model",
    curve,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

describe("EBATT-724 — rating anchors and the derivation module", () => {
  it("case 1: every chemistry's anchor is its table's last key, unity, and matches both other anchors", () => {
    for (const chemistry of CHEMISTRIES) {
      const table = CAPACITY_RATING_FACTORS[chemistry];
      const lastKey = Math.max(...Object.keys(table).map(Number));
      expect(ratingAnchorMinutes(chemistry)).toBe(lastKey);
      expect(table[lastKey]).toBe(1);
      expect(ratingAnchorMinutes(chemistry) / 60).toBe(8);
    }
    expect(DATASHEET_ANCHOR_MINUTES).toBe(ratingAnchorMinutes("vrla"));
    expect(ENVELOPE_BAND_MAX_MINUTES).toBe(ratingAnchorMinutes("vrla"));
  });

  it("case 2: rateHours is 8; refTempC is 20 for nicad and REFERENCE_CELSIUS for the rest", () => {
    for (const batteryType of CHEMISTRIES) {
      const basis = deriveCapacityRatingBasis({
        batteryType,
        designEndVoltage: null,
        curveEndVoltage: null,
        governingTiers: [],
      });
      expect(basis.rateHours).toBe(8);
      expect(basis.refTempC).toBe(
        batteryType === "nicad" ? NICAD_RATING_BASIS_TEMP_C : REFERENCE_CELSIUS,
      );
    }
  });

  it("case 3: deriveCapacityRatingBasis branches", () => {
    const base: RatingBasisInputs = {
      batteryType: "vrla",
      designEndVoltage: 1.85,
      curveEndVoltage: 1.85,
      governingTiers: ["datasheet", "datasheet"],
    };
    expect(deriveCapacityRatingBasis(base).endVoltageAppliedToCapacity).toBe(true);

    const oneTable: readonly KtTier[] = ["datasheet", "table"];
    expect(
      deriveCapacityRatingBasis({ ...base, governingTiers: oneTable })
        .endVoltageAppliedToCapacity,
    ).toBe(false);

    const allEnvelope: readonly KtTier[] = ["envelope", "envelope"];
    expect(
      deriveCapacityRatingBasis({ ...base, governingTiers: allEnvelope })
        .endVoltageAppliedToCapacity,
    ).toBe(false);

    expect(
      deriveCapacityRatingBasis({ ...base, governingTiers: [] })
        .endVoltageAppliedToCapacity,
    ).toBe(false);

    const mismatched = deriveCapacityRatingBasis({
      ...base,
      designEndVoltage: 1.8,
      curveEndVoltage: 1.85,
    });
    expect(mismatched.endCellVoltage).toBe(1.8);
    expect(mismatched.endVoltageAppliedToCapacity).toBe(false);

    const curveOnly = deriveCapacityRatingBasis({
      ...base,
      designEndVoltage: null,
      curveEndVoltage: 1.85,
    });
    expect(curveOnly.endCellVoltage).toBe(1.85);
    expect(curveOnly.endVoltageAppliedToCapacity).toBe(true);

    const neither = deriveCapacityRatingBasis({
      ...base,
      designEndVoltage: null,
      curveEndVoltage: null,
      governingTiers: ["datasheet"],
    });
    expect(neither.endCellVoltage).toBeNull();
    expect(neither.endVoltageAppliedToCapacity).toBe(false);
  });
});

describe("EBATT-724 — the engine always appends capacityRatingBasis", () => {
  it("case 4: production case states the 8-hour / 25 °C basis with no end voltage", () => {
    const r = sizeProductionCase();
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: null,
      endVoltageAppliedToCapacity: false,
    });
  });

  it("case 5: a supplied end voltage is echoed and the flag stays false (table-only arithmetic)", () => {
    const r = withVoltage({
      endOfDischargeVoltage: 1.8,
      cableVoltageDrop: 0,
    });
    expect(r.requiredCellCapacity).toBe(120);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.8,
      endVoltageAppliedToCapacity: false,
    });
  });

  it("case 6: a voltage window without an end voltage reports the vrla default 1.85", () => {
    const r = withVoltage({ minOperatingVoltage: 42, cableVoltageDrop: 0 });
    expect(r.capacityRatingBasis?.endCellVoltage).toBe(1.85);
  });

  it("case 7: a datasheet-governed section keyed to the design voltage sets the flag true", () => {
    const r = withCurve(
      [makeLoad(120)],
      CURVE_BITES_AT_185,
      { endOfDischargeVoltage: 1.85 },
    );
    expect(r.sizingProvenance).toBe("datasheet-measured");
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.85,
      endVoltageAppliedToCapacity: true,
    });
  });

  it("case 8: the 480-minute anchor resolves as the table, so a curve there does not set the flag", () => {
    const r = withCurve([PRODUCTION_LOAD], CURVE_BITES_AT_185);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.85,
      endVoltageAppliedToCapacity: false,
    });
  });

  it("case 9: nicad still states the 8-hour basis with no end voltage; lithium has no basis and the LFP block", () => {
    const nicad = calculateIEEE485BatterySize(
      [PRODUCTION_LOAD],
      "nicad",
      25,
      1.15,
      48,
    );
    expect(nicad, "engine returned null").not.toBeNull();
    expect(nicad!.capacityRatingBasis?.rateHours).toBe(8);
    expect(nicad!.capacityRatingBasis?.refTempC).toBe(NICAD_RATING_BASIS_TEMP_C);
    expect(nicad!.capacityRatingBasis?.endCellVoltage).toBeNull();

    // EBATT-912 Sprint 3: lithium returns before the section method, so it
    // states no capacity-rating basis and carries the LFP-1 block instead.
    const lithium = calculateIEEE485BatterySize(
      [PRODUCTION_LOAD],
      "lithium",
      25,
      1.15,
      48,
    );
    expect(lithium, "engine returned null").not.toBeNull();
    expect(lithium!.capacityRatingBasis).toBeUndefined();
    expect(lithium!.lithiumSizing).toBeDefined();
    expect(lithium!.lithiumSizing!.methodVersion).toBe("LFP-2");
    expect(lithium!.requiredCellCapacity).toBe(127);
  });

  it("case 10: the curve's own anchor states the basis only when every governing period is on it", () => {
    const nicadDatasheet: RatingBasisInputs = {
      batteryType: "nicad",
      designEndVoltage: null,
      curveEndVoltage: 1,
      governingTiers: ["datasheet"],
      curveAnchorMinutes: 300,
    };
    expect(deriveCapacityRatingBasis(nicadDatasheet)).toEqual({
      rateHours: 5,
      refTempC: NICAD_RATING_BASIS_TEMP_C,
      endCellVoltage: 1,
      endVoltageAppliedToCapacity: true,
    });

    // No anchor supplied: the generic NiCd table's last key (480 min = 8 h).
    expect(
      deriveCapacityRatingBasis({ ...nicadDatasheet, curveAnchorMinutes: null })
        .rateHours,
    ).toBe(8);

    // A mixed section: only one period is on the curve, so 8 h stands.
    const mixed: readonly KtTier[] = ["datasheet", "table"];
    expect(
      deriveCapacityRatingBasis({ ...nicadDatasheet, governingTiers: mixed })
        .rateHours,
    ).toBe(8);

    // A lead-acid curve anchors at 480, so its own 8-hour basis is unchanged.
    expect(
      deriveCapacityRatingBasis({
        ...nicadDatasheet,
        batteryType: "vla",
        curveAnchorMinutes: 480,
      }).rateHours,
    ).toBe(8);
  });

  it("case 11: a NiCd datasheet-governed engine result reports the curve's 5-hour C5 basis", () => {
    const nicadBites: DatasheetCurve = {
      endVoltageVpc: 1,
      anchorMinutes: 300,
      fractions: { 60: 0.77, 180: 0.936, 300: 1.03 },
      measuredRange: { minMinutes: 60, maxMinutes: 300 },
      pointCount: 3,
    };
    const r = calculateIEEE485BatterySize(
      [makeLoad(60)],
      "nicad",
      25,
      1.15,
      48,
      undefined,
      undefined,
      undefined,
      "no-model",
      nicadBites,
    );
    expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
    expect(r!.sizingProvenance).toBe("out-of-scope-chemistry");
    expect(r!.capacityRatingBasis).toEqual({
      rateHours: 5,
      refTempC: NICAD_RATING_BASIS_TEMP_C,
      endCellVoltage: 1,
      endVoltageAppliedToCapacity: true,
    });
  });
});

interface CorpusArgs {
  loads: LoadStep[];
  batteryType: IEEE485BatteryType;
  temperature: number;
  designMargin: number;
  systemVoltage: number;
  voltageInputs?: RawVoltageWindowFields;
  datasheetCurve?: DatasheetCurve;
  constructionClassBasis: "no-model";
}

interface CorpusEntry {
  id: string;
  args: CorpusArgs;
  result: Record<string, unknown>;
}

interface Fixture {
  capturedFrom: string;
  request: unknown;
  result: Record<string, unknown>;
  corpus: CorpusEntry[];
}

const FIXTURE_PATH =
  "src/__tests__/calculations/fixtures/ieee485-rating-basis-main.json";

function loadFixture(): Fixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Fixture;
}

/**
 * A live result with the keys added after the snapshot removed, for the
 * byte-identity comparison: `capacityRatingBasis` (EBATT-724) and
 * `chargeVoltageCompensation` (EBATT-787). The snapshot itself is not edited.
 */
function withoutBasis(result: IEEE485Result): Record<string, unknown> {
  const roundTripped = JSON.parse(JSON.stringify(result)) as Record<
    string,
    unknown
  >;
  delete roundTripped.capacityRatingBasis;
  delete roundTripped.chargeVoltageCompensation;
  return roundTripped;
}

/**
 * EBATT-804 Sprint 4 — the ONE corpus entry the VLA envelope routing moves.
 *
 * `matrix-06-vla-60min-25C-1.15` was captured while `FLOORED_CHEMISTRIES` was
 * `["vrla"]`, so its 60-minute VLA period resolved the shipped table
 * (Kt 0.833, 18 Ah). Wiring `vla` to its own OPzS envelope makes the VLA @60
 * cell 0.3468333333333333 (`OPZS_ENVELOPE[60]`) and the requirement 44 Ah.
 * This enumerates exactly the keys that move, each pinned to a single engine
 * run; every other entry still compares `toEqual` against the untouched
 * capture, and the fixture itself is never regenerated (S4.9 condition 1).
 */
function vlaEnvelopeOverride(
  captured: Record<string, unknown>,
): Record<string, unknown> {
  const expected = JSON.parse(JSON.stringify(captured)) as Record<
    string,
    unknown
  >;
  expected.uncorrectedCellSize = 30.0336376741951;
  expected.requiredCellCapacity = 44;
  expected.stringCapacity = 44;
  expected.energyCapacity = 2.1;
  expected.maxCumulativeCellSize = 30.0336376741951;
  expected.worstCaseKt = 0.3468333333333333;
  expected.subHourFloorApplied = true;
  expected.sizingProvenance = "envelope-estimate";
  const periods = expected.periods as Array<Record<string, unknown>>;
  periods[0].Kt = 0.3468333333333333;
  periods[0].cellSizeContribution = 30.0336376741951;
  periods[0].cumulativeCellSize = 30.0336376741951;
  periods[0].ktFloorApplied = true;
  expected.complianceNotes = [
    "Method: IEEE Std 485-2020 §6 duty-cycle method.",
    "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue (VLA (Flooded)).",
    "Design margin of 15% applied per §6.3.3.",
    VLA_ENVELOPE_NOTE,
  ];
  return expected;
}

/**
 * EBATT-964 Sprint 5 — the two NiCd corpus entries (both at 25 °C, so no answer
 * moves) carry the new IEEE 1115 note block. `withoutBasis` already removes
 * `capacityRatingBasis`, so the note array is the only key this sprint moves.
 * Mirrors `vlaEnvelopeOverride`: enumerate the changed key only, never regenerate
 * the snapshot.
 */
const NICAD_CORPUS_NOTES = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_METHOD_NOTE_TABLE,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
  NICAD_CONSTANT_POTENTIAL_NOTE,
] as const;

function nicadCorpusOverride(
  captured: Record<string, unknown>,
): Record<string, unknown> {
  const expected = JSON.parse(JSON.stringify(captured)) as Record<
    string,
    unknown
  >;
  expected.complianceNotes = [...NICAD_CORPUS_NOTES];
  return expected;
}

/**
 * EBATT-986: the datasheet-governed entries are enumerated from the captured
 * notes, not a hand-typed id list. `subHourFloorApplied` no longer counts a
 * datasheet-governed bit (it is the envelope tier only); the datasheet tier
 * reports itself through the optional `datasheetKtApplied` key, emitted only
 * when true. The snapshot itself is never regenerated.
 */
function hasDatasheetNote(result: Record<string, unknown>): boolean {
  return (result.complianceNotes as string[]).some((n) =>
    n.startsWith("Cell-specific datasheet factor applied:"),
  );
}

function hasEnvelopeNote(result: Record<string, unknown>): boolean {
  return (result.complianceNotes as string[]).some(
    (n) =>
      n.startsWith("Conservative envelope bound applied:") ||
      n.startsWith("Conservative VLA envelope bound applied:"),
  );
}

function datasheetCorpusOverride(
  captured: Record<string, unknown>,
): Record<string, unknown> {
  const expected = JSON.parse(JSON.stringify(captured)) as Record<
    string,
    unknown
  >;
  // A mixed entry (datasheet + envelope) keeps `subHourFloorApplied: true`;
  // a datasheet-only entry was captured with the old any-bound rollup `true`.
  if (!hasEnvelopeNote(captured)) expected.subHourFloorApplied = false;
  expected.datasheetKtApplied = true;
  return expected;
}

describe("EBATT-724 — A2 corpus replay (byte identity of every pre-existing key)", () => {
  it("case 10: replays the RA-724a request and all 70 corpus entries", () => {
    const fixture = loadFixture();
    expect(fixture.corpus).toHaveLength(70);
    // EBATT-986: exactly 8 datasheet-only entries (S2-1-V0..V3, S2-6-V0..V3)
    // and 4 mixed ones (S2-8-V0..V3). A third pattern is a finding.
    const datasheetEntries = fixture.corpus.filter((e) =>
      hasDatasheetNote(e.result),
    );
    expect(datasheetEntries).toHaveLength(12);
    expect(datasheetEntries.filter((e) => hasEnvelopeNote(e.result))).toHaveLength(4);

    // The top-level request goes through the route's argument list, as captured.
    const parsed = ieee485InputSchema.parse(fixture.request);
    const fromRequest = calculateIEEE485BatterySize(
      parsed.loads,
      parsed.batteryType,
      parsed.temperature,
      resolveDesignMargin(parsed.batteryType, parsed.designMargin),
      parsed.systemVoltage,
      parsed.agingFactor,
      {
        endOfDischargeVoltage: parsed.endOfDischargeVoltage,
        equalizeVoltage: parsed.equalizeVoltage,
        minOperatingVoltage: parsed.minOperatingVoltage,
        maxChargeVoltage: parsed.maxChargeVoltage,
        cableVoltageDrop: parsed.cableVoltageDrop,
      },
      "unknown",
      "no-model",
      undefined,
    );
    expect(fromRequest, "engine returned null for the fixture request").not.toBeNull();
    expect(withoutBasis(fromRequest!)).toEqual(fixture.result);
    expect(Object.keys(fromRequest!).at(-1)).toBe("chargeVoltageCompensation");
    expect(Object.keys(fromRequest!).at(-2)).toBe("capacityRatingBasis");
    expect(Object.keys(fromRequest!).sort()).toEqual(
      [
        ...Object.keys(fixture.result),
        "capacityRatingBasis",
        "chargeVoltageCompensation",
      ].sort(),
    );

    for (const entry of fixture.corpus) {
      const args = entry.args;
      const r = calculateIEEE485BatterySize(
        args.loads,
        args.batteryType,
        args.temperature,
        args.designMargin,
        args.systemVoltage,
        undefined,
        args.voltageInputs,
        undefined,
        args.constructionClassBasis,
        args.datasheetCurve,
      );
      expect(r, `engine returned null for corpus entry ${entry.id}`).not.toBeNull();
      // EBATT-912 Sprint 3: the two lithium entries left the section method, so
      // their whole result changes. Assert the LFP-1 answer and the absence of
      // the two post-section keys instead of replaying a lead-acid shape.
      if (args.batteryType === "lithium") {
        const expected =
          entry.id === "matrix-08-lithium-60min-25C-1.15" ? 16 : 127;
        expect(r!.requiredCellCapacity, entry.id).toBe(expected);
        expect(r!.worstCaseKt, entry.id).toBe(1);
        expect(r!.lithiumSizing?.methodVersion, entry.id).toBe("LFP-2");
        expect(r!.capacityRatingBasis, entry.id).toBeUndefined();
        expect(r!.chargeVoltageCompensation, entry.id).toBeUndefined();
        expect(Object.keys(r!), entry.id).not.toContain("capacityRatingBasis");
        continue;
      }
      const datasheet = hasDatasheetNote(entry.result);
      const expected =
        entry.id === "matrix-06-vla-60min-25C-1.15"
          ? vlaEnvelopeOverride(entry.result)
          : entry.args.batteryType === "nicad"
            ? nicadCorpusOverride(entry.result)
            : datasheet
              ? datasheetCorpusOverride(entry.result)
              : entry.result;
      expect(withoutBasis(r!), entry.id).toEqual(expected);
      expect(Object.keys(r!).at(-1), entry.id).toBe("chargeVoltageCompensation");
      expect(Object.keys(r!).at(-2), entry.id).toBe("capacityRatingBasis");
      expect(Object.keys(r!).sort(), entry.id).toEqual(
        [
          ...Object.keys(entry.result),
          "capacityRatingBasis",
          "chargeVoltageCompensation",
          ...(datasheet ? ["datasheetKtApplied"] : []),
        ].sort(),
      );
      if (!datasheet) {
        expect(Object.keys(r!), entry.id).not.toContain("datasheetKtApplied");
      }
    }
  });
});
