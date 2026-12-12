/**
 * EBATT-964 Sprint 1 — the client-safe NiCd method contract: the rating basis, the plate types, the
 * input error and the exact copy the calculator, report and notes will print once Sprints 2 to 5 wire
 * the method in. Nothing imports this module in Sprint 1.
 *
 * Pure: no imports, no I/O. The committed derating data itself is server-only
 * (`server/nicad/derating-data.ts`); this module carries no factor.
 *
 * Method: IEEE Std 1115-2025 6.5.3 with manufacturer derating factors per 6.3.2, on a 20 °C rating
 * basis (ADR-083). The standard supplies no temperature table, so every numeric factor comes from the
 * committed manufacturer data, not from this file.
 */

/** The NiCd rating basis: the printed C5 capacity is stated at 20 °C. */
export const NICAD_RATING_BASIS_TEMP_C = 20;
/** Below this the source manual requires a special electrolyte. */
export const NICAD_COLDEST_SIZED_TEMP_C = -20;

/** The three plate types with a published derating curve. */
export type NicadPocketPlateType = "L" | "M" | "H";
/** `sintered` has no published curve; `unknown` falls back to the most cautious pocket type. */
export type NicadPlateType = NicadPocketPlateType | "sintered" | "unknown";

/** The route returns this as 400 `validation_error`; other callers surface its message. */
export class NicadSizingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NicadSizingInputError";
  }
}

/** Copy for a result whose capacity rating factor is the shipped generic NiCd table. */
export const NICAD_METHOD_NOTE_TABLE =
  "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis, " +
  "with no credit above 20 °C (6.3.2); the capacity rating factor is the shipped generic NiCd " +
  "table, whose source is not recorded.";

/** Copy for a result whose capacity rating factor comes from the selected product's datasheet. */
export const NICAD_METHOD_NOTE_DATASHEET =
  "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis, " +
  "with no credit above 20 °C (6.3.2).";

/** The state-of-charge assumption: no input, a fully charged battery. */
export const NICAD_STATE_OF_CHARGE_NOTE =
  "The battery is assumed fully charged when the discharge starts (IEEE Std 1115-2025 6.3.3.3).";

/** 6.4: the generic table does not state its charging basis, so no correction is claimed. */
export const NICAD_CONSTANT_POTENTIAL_NOTE =
  "No correction for prolonged float charging applied (IEEE Std 1115-2025 6.4): the generic NiCd " +
  "table does not state its charging basis.";

/** Warning when a duty-cycle term is shorter than the plate type's fastest published curve. */
export const NICAD_SHORT_TIME_WARNING =
  "Part of this duty cycle is shorter than the fastest published derating curve for this plate " +
  "type. The lowest published factor was used; confirm the cold short-time performance with the " +
  "battery manufacturer.";

/**
 * Ageing copy. An entered factor wins; otherwise the shipped 1.20 is eBatt's own default and the
 * sentence says so, because 6.3.3.4 sets no default.
 */
export function nicadAgeingNote(factor: number, entered: boolean): string {
  const shown = factor.toFixed(2);
  if (entered) {
    return `Ageing factor ${shown} applied as entered (IEEE Std 1115-2025 6.3.3.4).`;
  }
  return (
    `Ageing factor ${shown} applied: an eBatt default, equal to replacement at about ` +
    `${Math.round(100 / factor)} % of rated capacity. IEEE Std 1115-2025 6.3.3.4 sets no default.`
  );
}

const DERATING_SOURCE_PREFIX = "Provisional temperature derating by discharge time";
const DERATING_SOURCE_SUFFIX =
  "from Saft's Ni-Cd block battery technical manual (August 2018, section 6.4). It may not be " +
  "this battery manufacturer's data; IEEE Std 1115-2025 6.3.2 leaves the factors to the " +
  "manufacturer. Confirm them before ordering.";

/**
 * The source and provisional-status sentence for a plate type. `sintered` has no derating curve at
 * all, so asking for its note is a programming error, not user copy.
 */
export function nicadDeratingSourceNote(plate: NicadPlateType): string {
  if (plate === "sintered") {
    throw new Error("no derating source note for sintered plate");
  }
  const subject =
    plate === "unknown"
      ? "for the most cautious of the L, M and H pocket plate types, because the plate type is not known"
      : `for ${plate}-type pocket plate cells`;
  return `${DERATING_SOURCE_PREFIX} ${subject}, ${DERATING_SOURCE_SUFFIX}`;
}
