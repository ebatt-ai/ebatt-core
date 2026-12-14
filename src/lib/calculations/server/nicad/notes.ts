/**
 * EBATT-964 Sprint 4 — the NiCd compliance-note block (spec §4.7).
 *
 * Composes the ordered notes a NiCd result prints once Sprint 5 wires the method
 * in. The copy is owned elsewhere and imported, never retyped: the method,
 * ageing, state-of-charge, constant-potential and derating-source sentences live
 * in `shared/nicad-method.ts`, the generic label in
 * `shared/ieee485-chemistry-scope.ts`, and the datasheet Kt basis in
 * `server/tables/kt-nicad-derive.ts`. Nothing imports this module in Sprint 4.
 */
import "server-only";

import { marginFactorToPercent } from "@/lib/calculations/shared/constants-public";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_CONSTANT_POTENTIAL_NOTE,
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
  nicadDeratingSourceNote,
  type NicadPlateType,
} from "@/lib/calculations/shared/nicad-method";
import { NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";

/** Spec §2.5 item 5: the cold factors gave a smaller battery than at 20 °C, so the 20 °C size wins. */
export const NICAD_HELD_AT_20_NOTE =
  "For this duty cycle the cold factors gave a smaller battery than at 20 °C, so the 20 °C size is used.";

export interface NicadNoteInputs {
  readonly datasheetGoverned: boolean;
  readonly designMargin: number;
  readonly ageingFactor: number;
  readonly ageingEntered: boolean;
  /** Present only below 20 °C. */
  readonly derating?: {
    readonly plate: NicadPlateType;
    readonly effectiveFactor: number;
    readonly heldAt20: boolean;
  };
}

/**
 * Sprint 5 will pass this block to `generateComplianceNotes` in place of the NiCd
 * method, margin and temperature notes. Nothing imports it in Sprint 4.
 *
 * Order is binding (§4.7): Kt basis → method → margin → [temperature → source →
 * held-at-20] → ageing → state of charge → constant-potential (table wording only).
 * `NICAD_IEEE1115_DATASHEET_NOTE` and `LONG_END_CLAMP_NOTE` are appended by the
 * engine, not composed here.
 */
export function buildNicadComplianceNotes(input: NicadNoteInputs): string[] {
  const notes: string[] = [];
  notes.push(
    input.datasheetGoverned ? NICAD_IEEE1115_KT_BASIS : GENERIC_ESTIMATE_LABEL,
  );
  notes.push(
    input.datasheetGoverned ? NICAD_METHOD_NOTE_DATASHEET : NICAD_METHOD_NOTE_TABLE,
  );
  notes.push(`Design margin of ${marginFactorToPercent(input.designMargin)}% applied.`);
  if (input.derating) {
    notes.push(
      `Temperature correction factor ${input.derating.effectiveFactor.toFixed(3)} applied.`,
    );
    notes.push(nicadDeratingSourceNote(input.derating.plate));
    if (input.derating.heldAt20) notes.push(NICAD_HELD_AT_20_NOTE);
  }
  notes.push(nicadAgeingNote(input.ageingFactor, input.ageingEntered));
  notes.push(NICAD_STATE_OF_CHARGE_NOTE);
  // §2.6: a datasheet-governed result already carries the C.2 no-float-correction
  // sentence in NICAD_IEEE1115_DATASHEET_NOTE, which the engine appends; only the
  // table wording adds it here.
  if (!input.datasheetGoverned) notes.push(NICAD_CONSTANT_POTENTIAL_NOTE);
  return notes;
}
