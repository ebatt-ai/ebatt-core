/**
 * EBATT-964 Sprint 4 — pin the NiCd compliance-note block (spec §4.7).
 *
 * The shipped copy is imported from its owning modules (it is already pinned
 * byte for byte in `nicad-method-copy.test.ts`). Only this sprint's new literal,
 * `NICAD_HELD_AT_20_NOTE`, is retyped here so an accidental edit to `notes.ts`
 * fails loudly. Each case asserts the composed array exactly.
 */
import { describe, expect, it, vi } from "vitest";

// `notes.ts` carries `import 'server-only'`, which throws outside a react-server
// condition. MUST precede the module import.
vi.mock("server-only", () => ({}));

import { NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_CONSTANT_POTENTIAL_NOTE,
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
  nicadDeratingSourceNote,
} from "@/lib/calculations/shared/nicad-method";
import {
  buildNicadComplianceNotes,
  NICAD_HELD_AT_20_NOTE,
  type NicadNoteInputs,
} from "@/lib/calculations/server/nicad/notes";

/** Spec §4.7, retyped: this sprint owns the literal. */
const HELD_AT_20 =
  "For this duty cycle the cold factors gave a smaller battery than at 20 °C, so the 20 °C size is used.";

const DEFAULT_AGEING =
  "Ageing factor 1.20 applied: an eBatt default, equal to replacement at about 83 % of rated " +
  "capacity. IEEE Std 1115-2025 6.3.3.4 sets no default.";
const ENTERED_AGEING = "Ageing factor 1.30 applied as entered (IEEE Std 1115-2025 6.3.3.4).";
const MARGIN = "Design margin of 15% applied.";
const TEMPERATURE = "Temperature correction factor 1.515 applied.";

function build(overrides: Partial<NicadNoteInputs> = {}): string[] {
  return buildNicadComplianceNotes({
    datasheetGoverned: false,
    designMargin: 1.15,
    ageingFactor: 1.2,
    ageingEntered: false,
    ...overrides,
  });
}

describe("buildNicadComplianceNotes (EBATT-964 Sprint 4)", () => {
  it("pins NICAD_HELD_AT_20_NOTE to the §4.7 literal", () => {
    expect(NICAD_HELD_AT_20_NOTE).toBe(HELD_AT_20);
  });

  it("table, 25 °C, default ageing: no derating block", () => {
    expect(build()).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN,
      DEFAULT_AGEING,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
  });

  it("table, 25 °C, entered ageing 1.30", () => {
    expect(build({ ageingFactor: 1.3, ageingEntered: true })).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN,
      ENTERED_AGEING,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
  });

  it("table, -10 °C, L plate, not held at 20 °C", () => {
    expect(
      build({
        derating: { plate: "L", effectiveFactor: 1.515, heldAt20: false },
      }),
    ).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN,
      TEMPERATURE,
      nicadDeratingSourceNote("L"),
      nicadAgeingNote(1.2, false),
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
  });

  it("table, -10 °C, unknown plate, not held at 20 °C", () => {
    expect(
      build({
        derating: { plate: "unknown", effectiveFactor: 1.515, heldAt20: false },
      }),
    ).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN,
      TEMPERATURE,
      nicadDeratingSourceNote("unknown"),
      nicadAgeingNote(1.2, false),
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
  });

  it("table, -10 °C, unknown plate, held at 20 °C: the hold note sits before ageing", () => {
    expect(
      build({
        derating: { plate: "unknown", effectiveFactor: 1.515, heldAt20: true },
      }),
    ).toEqual([
      GENERIC_ESTIMATE_LABEL,
      NICAD_METHOD_NOTE_TABLE,
      MARGIN,
      TEMPERATURE,
      nicadDeratingSourceNote("unknown"),
      HELD_AT_20,
      nicadAgeingNote(1.2, false),
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
    ]);
  });

  it("datasheet, 25 °C, default ageing: no constant-potential note", () => {
    expect(build({ datasheetGoverned: true })).toEqual([
      NICAD_IEEE1115_KT_BASIS,
      NICAD_METHOD_NOTE_DATASHEET,
      MARGIN,
      nicadAgeingNote(1.2, false),
      NICAD_STATE_OF_CHARGE_NOTE,
    ]);
  });

  it("datasheet, -10 °C, L plate: derating block, still no constant-potential note", () => {
    expect(
      build({
        datasheetGoverned: true,
        derating: { plate: "L", effectiveFactor: 1.515, heldAt20: false },
      }),
    ).toEqual([
      NICAD_IEEE1115_KT_BASIS,
      NICAD_METHOD_NOTE_DATASHEET,
      MARGIN,
      TEMPERATURE,
      nicadDeratingSourceNote("L"),
      nicadAgeingNote(1.2, false),
      NICAD_STATE_OF_CHARGE_NOTE,
    ]);
  });

  it("emits no '§' and no 'IEEE Std 485' in any note", () => {
    const cases: readonly NicadNoteInputs[] = [
      { datasheetGoverned: false, designMargin: 1.15, ageingFactor: 1.2, ageingEntered: false },
      { datasheetGoverned: false, designMargin: 1.15, ageingFactor: 1.3, ageingEntered: true },
      {
        datasheetGoverned: false,
        designMargin: 1.15,
        ageingFactor: 1.2,
        ageingEntered: false,
        derating: { plate: "L", effectiveFactor: 1.515, heldAt20: false },
      },
      {
        datasheetGoverned: false,
        designMargin: 1.15,
        ageingFactor: 1.2,
        ageingEntered: false,
        derating: { plate: "unknown", effectiveFactor: 1.515, heldAt20: true },
      },
      { datasheetGoverned: true, designMargin: 1.15, ageingFactor: 1.2, ageingEntered: false },
      {
        datasheetGoverned: true,
        designMargin: 1.15,
        ageingFactor: 1.2,
        ageingEntered: false,
        derating: { plate: "L", effectiveFactor: 1.515, heldAt20: false },
      },
    ];
    for (const input of cases) {
      for (const note of buildNicadComplianceNotes(input)) {
        expect(note).not.toContain("§");
        expect(note).not.toContain("IEEE Std 485");
      }
    }
  });
});
