/**
 * EBATT-782 Sprint 2 (#714, ruling F; ADR-016 (j.ii)) — the engine's Kt note names
 * exactly the tier(s) the governing section used: the generic table, the class
 * envelope, the product's own datasheet curve, or a mix.
 *
 * Expected notes are RETYPED, not imported: comparing the engine with its own note
 * builder (`ktProvenanceNote`) or the shared phrase constants would pass for any
 * value they held. The disclosure notes are imported because they are the gates
 * the equivalence in case 6 is stated against, not the subject of the assertion.
 */
import { readFileSync } from "node:fs";

import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede every subject import.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  generateComplianceNotes,
} from "@/lib/calculations/server/engine-ieee485";
import { DATASHEET_KT_NOTE } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import { SUB_HOUR_FLOOR_NOTE } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { VLA_ENVELOPE_NOTE } from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";

const METHOD_NOTE = "Method: IEEE Std 485-2020 §6 duty-cycle method.";
const M = "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3";
const TABLE_PHRASE =
  "the generic per-chemistry table, whose source is not recorded";
const ENVELOPE_PHRASE =
  "the conservative class envelope derived from the measured discharge series in the eBatt catalogue";
const DATASHEET_PHRASE =
  "this product's own measured datasheet discharge curve";

const TABLE = (name: string): string =>
  `${M}; values from ${TABLE_PHRASE} (${name}).`;
const ENV = (name: string): string =>
  `${M}; values from ${ENVELOPE_PHRASE} (${name}).`;
const DS = (name: string): string =>
  `${M}; values from ${DATASHEET_PHRASE} (${name}).`;
const ENV_TABLE =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue and the generic per-chemistry table, whose source is not recorded, each for some periods of the governing section (VRLA).";

/** Retyped from `ieee485-datasheet-precedence.test.ts`: bound 0.7 < table 0.908 at 120 min. */
const CURVE_BITES: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.6, 120: 0.7, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

/** Corpus `shape-D1`'s loads, copied verbatim from the EBATT-724 fixture. */
const SHAPE_D1_LOADS: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 4.8,
    current: 100,
    startTime: 0,
    endTime: 1,
    duration: 1,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "4.8 kW [0,1]",
  },
  {
    id: 2,
    type: "dc",
    power: 2.4,
    current: 50,
    startTime: 1,
    endTime: 480,
    duration: 479,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "2.4 kW [1,480]",
  },
];

function makeLoad(durationMinutes: number, power = 0.5): LoadStep {
  return {
    id: 1,
    type: "dc",
    power,
    current: (power * 1000) / 48,
    startTime: 0,
    endTime: durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

function size(
  loads: LoadStep[],
  batteryType: IEEE485BatteryType,
  curve?: DatasheetCurve,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    batteryType,
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  expect(r, `engine returned null for ${batteryType}`).not.toBeNull();
  return r!;
}

interface CorpusEntry {
  id: string;
  args: {
    loads: LoadStep[];
    batteryType: IEEE485BatteryType;
    temperature: number;
    designMargin: number;
    systemVoltage: number;
    voltageInputs?: RawVoltageWindowFields;
    datasheetCurve?: DatasheetCurve;
    constructionClassBasis: "no-model";
  };
}

/** Replays the in-scope corpus through the LIVE engine, as `ieee485-rating-basis.test.ts` does. */
function replayInScopeCorpus(): Array<{ id: string; r: IEEE485Result }> {
  const fixture = JSON.parse(
    readFileSync(
      "src/__tests__/calculations/fixtures/ieee485-rating-basis-main.json",
      "utf8",
    ),
  ) as { corpus: CorpusEntry[] };
  return fixture.corpus
    .filter(
      (e) => e.args.batteryType === "vrla" || e.args.batteryType === "vla",
    )
    .map(({ id, args }) => {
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
      expect(r, `engine returned null for corpus entry ${id}`).not.toBeNull();
      return { id, r: r! };
    });
}

describe("EBATT-782 Sprint 2 — the engine's Kt note names the governing tiers", () => {
  it("1: vrla, 480 min, names the generic table only", () => {
    const r = size([makeLoad(480)], "vrla");
    expect(r.complianceNotes).toEqual([
      METHOD_NOTE,
      TABLE("VRLA"),
      "Design margin of 15% applied per §6.3.3.",
    ]);
    expect(r.sizingProvenance).toBe("catalogue-table");
    expect(r.requiredCellCapacity).toBe(120);
  });

  it("2: vla, 480 min, names the generic table with the VLA name", () => {
    expect(size([makeLoad(480)], "vla").complianceNotes[1]).toBe(
      TABLE("VLA (Flooded)"),
    );
  });

  it("3: vrla, 30 min, names the class envelope and keeps the disclosure last", () => {
    const notes = size([makeLoad(30)], "vrla").complianceNotes;
    expect(notes[1]).toBe(ENV("VRLA"));
    expect(notes).toHaveLength(4);
    expect(notes[notes.length - 1]).toBe(SUB_HOUR_FLOOR_NOTE);
  });

  it("4: vrla, 120 min with a biting curve, names the product's datasheet curve", () => {
    const r = size([makeLoad(120)], "vrla", CURVE_BITES);
    expect(r.complianceNotes[1]).toBe(DS("VRLA"));
    expect(r.complianceNotes).toContain(DATASHEET_KT_NOTE);
    expect(r.sizingProvenance).toBe("datasheet-measured");
  });

  it("5: shape-D1 names the envelope and the table, each for some periods", () => {
    const r = size(SHAPE_D1_LOADS, "vrla");
    expect(r.complianceNotes[1]).toBe(ENV_TABLE);
    expect(r.complianceNotes).toHaveLength(4);
    expect(r.complianceNotes[r.complianceNotes.length - 1]).toBe(
      SUB_HOUR_FLOOR_NOTE,
    );
    expect(r.sizingProvenance).toBe("catalogue-table");
  });

  it("6: across the in-scope corpus, each phrase appears exactly when its tier governed", () => {
    const replayed = replayInScopeCorpus();
    expect(replayed).toHaveLength(66);
    for (const { id, r } of replayed) {
      const kt = r.complianceNotes[1];
      const section = r.periods.slice(0, r.worstCasePeriod);
      const tableUsed =
        r.worstCasePeriod === 0 || section.some((p) => !p.ktFloorApplied);
      expect(kt.startsWith(`${M}; values from `), id).toBe(true);
      // EBATT-804 Sprint 4: the envelope channel is chemistry-worded, so the
      // envelope phrase in the provenance note must correspond to EITHER
      // disclosure note, and a VLA result must never carry the VRLA-worded one.
      expect(kt.includes(ENVELOPE_PHRASE), id).toBe(
        r.complianceNotes.includes(SUB_HOUR_FLOOR_NOTE) ||
          r.complianceNotes.includes(VLA_ENVELOPE_NOTE),
      );
      expect(kt.includes(DATASHEET_PHRASE), id).toBe(
        r.complianceNotes.includes(DATASHEET_KT_NOTE),
      );
      expect(kt.includes(TABLE_PHRASE), id).toBe(tableUsed);
      if (r.complianceNotes.includes(VLA_ENVELOPE_NOTE)) {
        expect(r.complianceNotes, id).not.toContain(SUB_HOUR_FLOOR_NOTE);
      }
    }
  });

  it("7: lithium and nicad carry no Kt note at 30 and 480 min (EBATT-763 unchanged)", () => {
    for (const batteryType of ["lithium", "nicad"] as const) {
      for (const minutes of [30, 480]) {
        const notes = size([makeLoad(minutes)], batteryType).complianceNotes;
        expect(
          notes.some((n) => n.startsWith("Capacity Rating Factors (Kt)")),
          `${batteryType} at ${minutes} min`,
        ).toBe(false);
      }
    }
  });

  it("8: no in-scope result keeps the legacy catalogue wording or its qualifier", () => {
    const results: IEEE485Result[] = [
      size([makeLoad(480)], "vrla"),
      size([makeLoad(480)], "vla"),
      size([makeLoad(30)], "vrla"),
      size([makeLoad(120)], "vrla", CURVE_BITES),
      size(SHAPE_D1_LOADS, "vrla"),
      ...replayInScopeCorpus().map(({ r }) => r),
    ];
    for (const r of results) {
      const all = r.complianceNotes.join("\n");
      expect(all).not.toContain("in-repo battery catalogue");
      expect(all).not.toContain("except where capped");
    }
  });

  it("names the table when governingTiers is left at its default (SPEC §4.3)", () => {
    const { complianceNotes } = generateComplianceNotes(
      1,
      25,
      1.15,
      1,
      "vrla",
      false,
      false,
    );
    expect(complianceNotes[1]).toBe(TABLE("VRLA"));
  });
});
