/**
 * EBATT-946 Sprint 3 — the NiCd datasheet-governed engine result.
 *
 * SUBJECT: `engine-ieee485.ts`'s two NiCd note branches and the curve-anchor
 * basis, driven by hand-written `DatasheetCurve` literals. The curve is NEVER
 * read back from the derivation, so each case stays falsifiable: a change in the
 * engine's gate or the note selection moves the assertion.
 *
 * Fixtures are fictional products only (OD-53 g). The request is a 48 V NiCd
 * duty cycle at 25 °C with a 15% margin; "no-model" keeps the class inert.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede every subject import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import {
  NICAD_IEEE1115_DATASHEET_NOTE,
  NICAD_IEEE1115_KT_BASIS,
} from "@/lib/calculations/server/tables/kt-nicad-derive";
import { DATASHEET_KT_NOTE } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import {
  CELL_SPECIFIC_FACTOR_NOTE_PREFIX,
  disclosesCellSpecificFactor,
} from "@/lib/calculations/shared/capacity-rating-basis";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_CONSTANT_POTENTIAL_NOTE,
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from "@/lib/calculations/shared/nicad-method";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

function makeLoad(
  durationMinutes: number,
  powerKw = 0.5,
  startTime = 0,
  id = 1,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime: startTime + durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

function size(loads: LoadStep[], curve?: DatasheetCurve): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    loads,
    "nicad",
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  expect(result, "engine returned null for a valid duty cycle").not.toBeNull();
  return result!;
}

/** At 60 min the table is 0.88, so 0.77 bites and the curve governs. */
const BITING_60_MIN: DatasheetCurve = {
  endVoltageVpc: 1,
  anchorMinutes: 300,
  fractions: { 60: 0.77, 180: 0.936, 300: 1.03 },
  measuredRange: { minMinutes: 60, maxMinutes: 300 },
  pointCount: 3,
};

/** At 300 min the table is 0.995 and the fraction is 1.0, so the curve does not bite. */
const NON_BITING_300_MIN: DatasheetCurve = {
  endVoltageVpc: 1,
  anchorMinutes: 300,
  fractions: { 60: 0.7142857, 180: 0.9142857, 300: 1 },
  measuredRange: { minMinutes: 60, maxMinutes: 300 },
  pointCount: 3,
};

const MARGIN_NOTE = "Design margin of 15% applied.";
const AGEING_NOTE = nicadAgeingNote(1.2, false);

function expectNoIeee485(note: string): void {
  expect(note).not.toContain("IEEE Std 485");
  expect(note).not.toContain("IEEE 485");
}

describe("EBATT-946 S3 — a datasheet-governed NiCd states its IEEE 1115 basis", () => {
  it("case 1: a biting 60-minute curve replaces the generic pair and states the C5 basis", () => {
    const r = size([makeLoad(60)], BITING_60_MIN);
    expect(r.complianceNotes).toEqual([
      NICAD_IEEE1115_KT_BASIS,
      NICAD_METHOD_NOTE_DATASHEET,
      MARGIN_NOTE,
      AGEING_NOTE,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_IEEE1115_DATASHEET_NOTE,
    ]);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 5,
      refTempC: 20,
      endCellVoltage: 1,
      endVoltageAppliedToCapacity: true,
    });
    expect(r.sizingProvenance).toBe("out-of-scope-chemistry");
    const notes = r.complianceNotes.join("\n");
    expect(notes).not.toContain(GENERIC_ESTIMATE_LABEL);
    expect(notes).not.toContain(DATASHEET_KT_NOTE);
    expect(notes).not.toContain("IEEE Std 485");
  });

  it("case 2: no curve keeps the generic three notes and the 8-hour basis", () => {
    const r = size([makeLoad(60)]);
    expect(r.complianceNotes).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN_NOTE,
      AGEING_NOTE,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 20,
      endCellVoltage: null,
      endVoltageAppliedToCapacity: false,
    });
  });

  it("case 3: a non-biting 300-minute curve keeps the table, the generic notes and the 8-hour basis", () => {
    const r = size([makeLoad(300)], NON_BITING_300_MIN);
    expect(r.complianceNotes).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN_NOTE,
      AGEING_NOTE,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 20,
      endCellVoltage: 1,
      endVoltageAppliedToCapacity: false,
    });
  });

  it("case 4: a mixed two-period cycle keeps the 8-hour basis but discloses the cell-specific factor", () => {
    // Rising profile: 0.2 kW 0-60, 0.5 kW 60-300. The section walk sizes the full
    // cycle; period 2's 240-minute time-to-end interpolates to ~0.9626 against the
    // table's 0.985, so the curve bites there while the 300-minute period stays on
    // the table.
    const r = size([makeLoad(60, 0.2, 0, 1), makeLoad(240, 0.5, 60, 2)], NON_BITING_300_MIN);
    expect(r.complianceNotes).toEqual([
      NICAD_IEEE1115_KT_BASIS,
      NICAD_METHOD_NOTE_DATASHEET,
      MARGIN_NOTE,
      AGEING_NOTE,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_IEEE1115_DATASHEET_NOTE,
    ]);
    expect(r.capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 20,
      endCellVoltage: 1,
      endVoltageAppliedToCapacity: false,
    });
    expect(disclosesCellSpecificFactor(r)).toBe(true);
  });

  it("case 5: the note constants carry their prefixes, cites and no IEEE 485 attribution", () => {
    expect(NICAD_IEEE1115_DATASHEET_NOTE.startsWith(CELL_SPECIFIC_FACTOR_NOTE_PREFIX)).toBe(true);
    expect(
      disclosesCellSpecificFactor({ complianceNotes: [NICAD_IEEE1115_DATASHEET_NOTE] }),
    ).toBe(true);
    expect(NICAD_IEEE1115_KT_BASIS).toContain("IEEE Std 1115-2025");
    expect(NICAD_IEEE1115_KT_BASIS).toContain("6.5.2");
    expect(NICAD_IEEE1115_KT_BASIS).toContain("C.1");
    expect(NICAD_IEEE1115_DATASHEET_NOTE).toContain("C.1");
    expect(NICAD_IEEE1115_DATASHEET_NOTE).toContain("C.2");
    expectNoIeee485(NICAD_IEEE1115_KT_BASIS);
    expectNoIeee485(NICAD_IEEE1115_DATASHEET_NOTE);
  });
});
