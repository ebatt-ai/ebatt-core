/**
 * EBATT-763 (#924) / ADR-016 (j.ii) (adr/ADR-016-capacity-rating-factor-kt.md:748):
 * which IEEE 485 chemistries may carry an IEEE 485 attribution, and the notes
 * that stand in for it when they may not. Client-safe (no `server-only`): the
 * engine, the PDF, the Calculation Record and the §8.A probe all read it.
 * Sprint 2 adds the report copy the paid PDF and the Calculation Record print
 * for an out-of-scope chemistry (titles, temperature basis, Method items,
 * Engineering Notes) and the document-level gate `reportCarriesIeee485Attribution`.
 * Refer to rating-factor tiers only as "the generic per-chemistry table",
 * "the envelope tier" and "the datasheet tier" — never by module file name
 * (two src/lib censuses; see sizing-provenance.ts:1-12).
 */
import type { IEEE485BatteryType } from "./types";
import {
  resolveSizingProvenance,
  type SizingProvenance,
} from "./sizing-provenance";
import { IEEE485_ENGINE_VERSION } from "./constants-public";

/** Owner answer 3 (2026-11-23), verbatim, no trailing full stop. */
export const GENERIC_ESTIMATE_LABEL =
  "Generic estimate, not IEEE 485 and not manufacturer data";

/** Ruling E: NiCd sizing belongs to IEEE 1115, which eBatt does not implement. */
export const NICAD_IEEE1115_NOTE =
  "NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.";

/** ADR-016 (j.ii): true only for the chemistries IEEE 485 covers. */
export function isIeee485Scoped(chemistry: IEEE485BatteryType): boolean {
  // One source for the scope set: EBATT-456 tests chemistry FIRST and
  // unconditionally, so the tier argument cannot change the answer.
  return (
    resolveSizingProvenance(chemistry, "table") !== "out-of-scope-chemistry"
  );
}

/** The notes that stand in place of the method note and the Kt note. */
export function outOfScopeChemistryNotes(
  chemistry: IEEE485BatteryType,
): string[] {
  return chemistry === "nicad"
    ? [GENERIC_ESTIMATE_LABEL, NICAD_IEEE1115_NOTE]
    : [GENERIC_ESTIMATE_LABEL];
}

/** " per <clause>" for an in-scope chemistry, "" otherwise. */
export function clauseCite(scoped: boolean, clause: string): string {
  return scoped ? ` per ${clause}` : "";
}

/** PDF title (and document metadata title) for an out-of-scope chemistry. */
export const GENERIC_ESTIMATE_REPORT_TITLE =
  "Battery Sizing Report (generic estimate)";

/** Calculation Record title for an out-of-scope chemistry. */
export const GENERIC_ESTIMATE_RECORD_TITLE =
  "Battery Sizing Calculation Record (generic estimate)";

/** PDF §1.1 body for an out-of-scope chemistry: names the table the engine reads. */
export const GENERIC_TEMPERATURE_BASIS =
  "K_temp comes from the lead-acid temperature correction table (IEEE 485 Table 1). " +
  "eBatt has no chemistry-specific temperature correction for lithium or NiCd.";

/** PDF §1.1 note below the coldest table row, out-of-scope chemistry. */
export const GENERIC_BELOW_TABLE_NOTE =
  "Below 4.4°C, the coldest row of that table, the factor is held at 1.300.";

/** Calculation Record "Method" items for an out-of-scope chemistry. */
export const GENERIC_METHOD_ITEMS: readonly string[] = [
  "Load profile analyzed by the duty-cycle section method",
  "Temperature correction factor applied from the lead-acid table",
  "Aging factor applied for end-of-life capacity",
];

/** PDF §2.4 body for an out-of-scope chemistry (no standard cited). */
export const GENERIC_DESIGN_MARGIN_BODY =
  "A design margin is applied to account for unforeseen additions to the DC system, less than optimum operating conditions, and aging of the battery.";

/** PDF §3 lead line for an out-of-scope chemistry. */
export const GENERIC_DUTY_CYCLE_LEAD =
  "Duty-cycle section method (generic estimate):";

/**
 * The four fixed PDF Engineering Notes bullets for an out-of-scope chemistry,
 * in order. The PDF renders each as its own `Text` node (the block is
 * `wrap={false}`); the array exists so the tests read the same source.
 */
export const GENERIC_ENGINEERING_NOTES: readonly string[] = [
  "Temperature correction from the lead-acid table; no chemistry-specific correction",
  "Design margin applied as entered",
  "Aging factor applied for end-of-life capacity",
  "Load profile analysis identifies worst-case duty cycle period",
];

/** Complement of the EBATT-456 scope set over `IEEE485BatteryType`. */
const OUT_OF_SCOPE_NAMES: readonly string[] = ["lithium", "nicad"];

/**
 * A document carries IEEE 485 attribution unless EITHER signal says the
 * chemistry is out of scope: the stored result's own verdict
 * (`sizingProvenance`, EBATT-456) or the chemistry string. Either one is
 * enough to withhold the claim. An unrecognised chemistry string with no
 * verdict keeps today's behaviour.
 */
export function reportCarriesIeee485Attribution(
  chemistry: string,
  sizingProvenance: SizingProvenance | undefined,
): boolean {
  if (sizingProvenance === "out-of-scope-chemistry") return false;
  return !OUT_OF_SCOPE_NAMES.includes(chemistry.trim().toLowerCase());
}

/** IEEE485_ENGINE_VERSION for in-scope; "<release> — generic duty-cycle estimate" otherwise. */
export function engineVersionLabel(scoped: boolean): string {
  if (scoped) return IEEE485_ENGINE_VERSION;
  const [release] = IEEE485_ENGINE_VERSION.split(" — ");
  return `${release} — generic duty-cycle estimate`;
}
