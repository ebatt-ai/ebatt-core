/**
 * EBATT-456 (P24) — customer-facing sizing-provenance label: WHICH SOURCE
 * produced the capacity rating factor that sized the battery. Client-safe
 * (no `server-only`): both calculators import `SIZING_PROVENANCE_COPY`.
 *
 * The tier vocabulary is declared HERE, not imported from the engine:
 * two static censuses walk every file under `src/lib/` for the
 * rating-factor table modules' own literal names, and this module is on
 * neither allowlist. Refer to a tier only by its `KtTier` symbol value —
 * never by module path, in code or in prose — the way
 * `class-resolution.ts:19-27` solved the identical problem.
 *
 * Cites ADR-016 (g.3) `adr/ADR-016-capacity-rating-factor-kt.md:140` and
 * (j.ii) `:730-733` only — the owner's 2026-08-31 clearance ruled every
 * other ADR-016 citation out of scope for this item.
 */
import type { IEEE485BatteryType } from "./types";

/**
 * Which tier's bound produced the governing Kt. Structurally identical to
 * `KtSource` (`engine-ieee485.ts:204`); declared separately, deliberately.
 */
export type KtTier = "datasheet" | "envelope" | "table";

/**
 * The label. Four arms, not three: ADR-016 (j.ii) `:730-733` rules `vla`
 * and the two out-of-scope chemistries differently and calls that
 * distinction "load-bearing" (`:744`).
 *
 * - `datasheet-measured`     — this product's OWN measured curve. The
 *   only arm ADR-016 (g.3) `:140` permits to claim IEEE 485 sizing.
 * - `envelope-estimate`      — a conservative envelope over the catalogue
 *   population; a preliminary estimate, not cell-specific (g.3).
 * - `catalogue-table`        — the shipped generic per-chemistry table;
 *   same (g.3) defect.
 * - `out-of-scope-chemistry` — `nicad` (IEEE 1115 governs) or `lithium`
 *   (unaddressed); (j.ii) `:748`: "MAY NOT CARRY AN IEEE 485 ATTRIBUTION
 *   AT ALL".
 */
export type SizingProvenance =
  | "datasheet-measured"
  | "envelope-estimate"
  | "catalogue-table"
  | "out-of-scope-chemistry";

/**
 * ADR-016 (j.ii): the chemistries IEEE 485 covers. Byte-identical in
 * membership to the datasheet tier's own chemistry gate (P23a). Typed as
 * the full union, not a narrowed tuple, so `.includes` type-checks.
 */
const IEEE485_SCOPED_CHEMISTRIES: readonly IEEE485BatteryType[] = [
  "vrla",
  "vla",
];

/**
 * Resolve the label. Chemistry scope is tested FIRST and unconditionally:
 * an out-of-scope chemistry may not carry an IEEE 485 attribution
 * regardless of which tier resolved its number.
 */
export function resolveSizingProvenance(
  chemistry: IEEE485BatteryType,
  tier: KtTier,
): SizingProvenance {
  if (!IEEE485_SCOPED_CHEMISTRIES.includes(chemistry)) {
    return "out-of-scope-chemistry";
  }
  if (tier === "datasheet") return "datasheet-measured";
  if (tier === "envelope") return "envelope-estimate";
  return "catalogue-table";
}

/**
 * Byte-exact user-facing copy, one entry per `SizingProvenance` arm.
 * Imported at every render site and asserted byte-exact by the Sprint 4
 * guard, as `badge-copy.ts` does for the discharge-provenance badges
 * (EBATT-416 §4.2).
 *
 * CLAIM <-> EFFECT PARITY (.claude/rules/quality-gates.md). Only
 * `datasheet-measured` makes the positive IEEE 485 sizing claim (ADR-016
 * (g.3) `:140`). The other three name what the value is and is not,
 * without asserting the number is wrong — a coverage/method limit is not
 * a calculation error (the CLASS_DEGRADE_NOTE discipline, EBATT-454 guard
 * case 5).
 */
export const SIZING_PROVENANCE_COPY: Readonly<
  Record<SizingProvenance, string>
> = {
  "datasheet-measured":
    "Datasheet-derived — the capacity rating factor came from this " +
    "product's own measured manufacturer discharge curve at the selected " +
    "end-of-discharge voltage. This is IEEE 485 sizing (ADR-016 (g.3)).",
  "envelope-estimate":
    "Preliminary estimate — the capacity rating factor came from a " +
    "conservative catalogue-wide envelope, not this product's own curve. " +
    "Not cell-specific; IEEE 485's sizing basis does not apply (ADR-016 " +
    "(g.3)).",
  "catalogue-table":
    "Preliminary estimate — the capacity rating factor came from the " +
    "shipped per-chemistry catalogue table, which is not cell-specific. " +
    "This is not the manufacturer-derived basis IEEE 485 requires for " +
    "sizing either (ADR-016 (g.3)).",
  "out-of-scope-chemistry":
    "Outside IEEE 485 scope — this chemistry is not addressed by IEEE " +
    "Std 485-2020, so this result carries no IEEE 485 conformance claim " +
    "(ADR-016 (j.ii)).",
} as const;

/** EBATT-790: the in-scope provenance arms the "Kt Basis" row can print. */
export type KtBasisProvenance = Exclude<SizingProvenance, "out-of-scope-chemistry">;

/**
 * EBATT-790: the Calculation Record's "Kt Basis" row value, one short form per
 * in-scope tier, in `ktProvenanceNote`'s vocabulary — not a copy of its full
 * sentences. The out-of-scope arm is excluded on purpose: `buildAssumptionsRows`
 * never reaches this function for it (its own arm prints `GENERIC_ESTIMATE_LABEL`),
 * and that label lives in `ieee485-chemistry-scope.ts`, which already imports this
 * module — importing it back would close a cycle.
 */
const KT_BASIS_ROW_VALUE: Readonly<Record<KtBasisProvenance, string>> = {
  "catalogue-table": "Generic per-chemistry table (source not recorded)",
  "envelope-estimate":
    "Conservative class envelope over the catalogue's measured series",
  "datasheet-measured": "This product's own measured datasheet curve",
};

/** The row value; an absent provenance predates EBATT-456, so state that, never a guess. */
export function ktBasisRowValue(provenance: KtBasisProvenance | undefined): string {
  return provenance === undefined
    ? "Not recorded"
    : KT_BASIS_ROW_VALUE[provenance];
}

/** Row/section label. One value, every arm. */
export const SIZING_PROVENANCE_HEADING = "Rating-factor source";
