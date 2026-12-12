/**
 * EBATT-458 (P10) — registry of every declared `BATTERY_SPECS` /
 * `INDUSTRY_FACTORS` field: does the sizing arithmetic read it, merely check
 * it against the finished result, or read it not at all. Client-safe: it
 * carries none of the guarded server-side imports, so both calculators and
 * the PDF can import the disclosure constants below. Imports NOTHING from
 * `src/lib/calculations/server/` — in particular not
 * `tables/battery-specs.ts` / `tables/industry-factors.ts`, both guarded the
 * same way (the trap `ieee485-pdf-claim-parity.test.ts:40-46` documents).
 * Field identifiers below are STRINGS naming fields, never imports of them.
 * House style follows `sizing-provenance.ts:1-16` (EBATT-456).
 *
 * EBATT-466 (A06): this module ALSO carries the DC System Configurator's
 * design-aid disclosure (`DESIGN_AID_NOTE` / `DESIGN_AID_TAG` below). Those two
 * constants classify an ENGINE OUTPUT, not a declared table field, so they sit
 * outside `ParameterReadStatus` / `DISCLOSURE_NOTE` / `DISPLAYED_PARAMETERS`.
 * They live here because this is the one client-safe home a component, a PDF,
 * a hook and a server engine can all import from.
 */

/** How a displayed design parameter relates to the sizing arithmetic. */
export type ParameterReadStatus =
  | "read" // Read as an input to the sized result.
  | "not-read" // Declared and rendered; read by nothing in the arithmetic.
  | "checked-not-sized"; // Checked against the FINISHED result, never fed back in. ADR-018 (b.11); engine-ieee485.ts:829.

export interface DisplayedParameter {
  /** Stable key, e.g. "battery-specs.maxDOD". Never a line number. */
  key: string;
  /** The source-expression fragment a surface uses to render it. */
  sourceExpression: string;
  status: ParameterReadStatus;
  /** Repo-relative files that render it. Exhaustive; re-verified on the tree. */
  surfaces: readonly string[];
  /** Why the status is what it is — an ADR/clause/commit, never an assertion. */
  basis: string;
}

/** Byte-identical to `IEEE485PDFReport.tsx:650`. Em dash (U+2014), not a hyphen. */
export const REFERENCE_ONLY_NOTE =
  "Reference value only — it is not applied in this calculation.";

/** Compact form for a table cell with no room for the sentence. Same tier as
 *  REFERENCE_ONLY_NOTE — lower-case parenthetical tag, the DESIGN_AID_TAG
 *  precedent. The record renders `Effective Efficiency (${REFERENCE_ONLY_TAG})`. */
export const REFERENCE_ONLY_TAG = "reference only";

/** ADR-018 (b.11). Only true because EBATT-457 (P09) is on `main` — SPEC.md §9.1. */
export const CHECKED_NOT_SIZED_NOTE =
  "Reference value — the sized result is checked against it, never sized from it.";

/**
 * ADR-017 ruling (e), owner 2026-09-02 (EBATT-466 / plan item A06).
 *
 * The IEEE 485 engine's capacity is the figure a customer procures against; the
 * DC System Configurator's `optimumBatteryCapacityAh` is a design aid. The two
 * disagree by +46.4 % on the same physical system and BOTH reach a vendor quote
 * request (ADR-017 (e.2), (e.3)).
 *
 * DISCHARGE NOTE: recorded in the ADR itself as of EBATT-489 Sprint 2 —
 * `adr/ADR-017-temperature-voltage-window-procurement.md:854-863` is `(e.4)`, now
 * headed "DISCHARGED 2026-09-02 — the owner ruled", retaining the original
 * "RULING: NOT ADJUDICATED HERE" text beneath it as history, not current state.
 * `(e.5)` at `:879` records the separate 2026-09-12 warm-side hold.
 *
 * NOT a `ParameterReadStatus` and deliberately absent from `DISCLOSURE_NOTE`:
 * that union classifies BATTERY_SPECS / INDUSTRY_FACTORS fields by whether the
 * arithmetic reads them. This answers a different question about an engine
 * OUTPUT. See EBATT-466 SPEC.md §4.1.
 *
 * Em dash (U+2014), not a hyphen — the same byte convention as
 * `REFERENCE_ONLY_NOTE` above.
 */
export const DESIGN_AID_NOTE =
  "Design aid only — not the procurement figure. Procure against the IEEE 485 sizing result.";

/** The compact form, for surfaces with no room for a sentence (the RFQ title,
 *  `useRequestQuote.ts` `buildDcscQuoteTitle`). Same ruling, same discharge. */
export const DESIGN_AID_TAG = "design aid";

/**
 * Owner ruling 2026-10-05 (EBATT-597 / DSC-P4-S2), recorded in ADR-017: the
 * rectifier-sizing counterpart of DESIGN_AID_NOTE. Rendered beside the derived
 * rectifier module count / installed kW of an equipment-rack BOM (BomPanel).
 * DESIGN_AID_NOTE's "Procure against the IEEE 485 sizing result" names battery
 * sizing and stays on the DCSC battery-capacity surfaces only.
 * Em dash (U+2014), matching REFERENCE_ONLY_NOTE / DESIGN_AID_NOTE above.
 */
export const RECTIFIER_DESIGN_AID_NOTE =
  "Design aid only — not the procurement figure. The module count comes from the rectification kW you entered (continuous DC load plus battery recharge allowance); confirm rectifier sizing and module selection with the vendor before procurement.";

/**
 * EBATT-601 (programme dsc-demo-polish, plan rev 1); narrowed by EBATT-603 (programme
 * dsc-controller): rendered in the BomPanel equipment-sizing block when moduleCount > 0 and the
 * scene summary carries no `controller`, i.e. the derived shelf's controller_provision is NULL /
 * unknown or its controller row did not resolve. A known provision gets a controller BOM line
 * ('slot'/'external') or the "Controller: included in …" note ('integrated') instead. Never
 * decided from component names: only controller_provision decides.
 */
export const SYSTEM_CONTROLLER_ADVISORY =
  "System controller not sized here: unless the selected shelf includes one, add a system controller (for example Smartpack S) and confirm with the vendor.";

/**
 * ADR-017 ruling (e), owner 2026-09-02 — the OTHER half of DESIGN_AID_NOTE.
 * Qualifies the IEEE 485 figure where it is displayed beside a DCSC value.
 * EBATT-486 Sprint 2 (#721): the Add Charger drawer previously called this
 * figure a "reference" value, the exact inverse of the ruling.
 * Em dash (U+2014), matching REFERENCE_ONLY_NOTE / DESIGN_AID_NOTE above.
 */
export const PROCUREMENT_FIGURE_NOTE =
  "Procurement figure — this is the capacity to buy against.";

/**
 * PRD §9.2 ruling (2) (`docs/prds/IEEE485-DCSC-RELATIONSHIP.md:422-452`), owner
 * 2026-08-17: the DCSC never supersedes IEEE 485. Rendered ONLY when a DCSC
 * recommendation's requirement falls below the IEEE 485 figure.
 *
 * A THIRD disclosure channel, deliberately: conditional like EBATT-462's
 * `warnings` but scoped to the Add Charger drawer, and therefore NOT routed
 * through the engine's `warnings` array (that would reach the standalone DCSC
 * page, which owner decision 5(c) puts out of scope) and NOT through
 * `capacityBasisNote` (static, input-independent — the A-6 tripwire).
 *
 * Deliberately absent from `DISCLOSURE_NOTE`, like `DESIGN_AID_NOTE` above:
 * that map keys off `ParameterReadStatus` and answers a different question.
 * Em dash (U+2014), matching REFERENCE_ONLY_NOTE / DESIGN_AID_NOTE above.
 *
 * AMENDMENT NOTE (EBATT-486 Sprint 3 re-review, 2026-09-12): SPEC.md §4.1
 * mandates this literal byte-for-byte and its first sentence read "The DC system
 * recommended below is sized under the IEEE 485 required capacity." That was a
 * claim-mismatch and is SUPERSEDED here. The condition that gates this sentence
 * (`AddChargerPanel.tsx:134-135`) tests the DCSC's COMPUTED REQUIREMENT
 * (`requirement.optimumBatteryCapacityAh`), which is not the capacity of
 * anything rendered below it, so the old subject was false in two reachable
 * states: (A) at `candidateCount === 0` the sentence sits directly above
 * `DcRecommendationCards.tsx:142-148`'s "No catalog system meets this
 * requirement" — nothing is recommended below; (B) `engine.ts:154` admits any
 * candidate with `batteryCapacityAmpHours >= requirement.optimumBatteryCapacityAh`
 * and never relates it to the IEEE 485 figure, so a 150 Ah system (requirement
 * 100, floor 120) renders as "Cheapest" beneath a sentence calling it undersized.
 * The RULING's substance is untouched — the second sentence is verbatim §4.1 and
 * the strict `<` boundary is unchanged; only the first sentence's SUBJECT now
 * names the quantity actually compared. Recorded here rather than by editing
 * SPEC.md — the same convention as the DISCHARGE NOTE above, which leaves stale
 * ADR-017 text unedited. §4.1 amendment is PENDING OPERATOR RATIFICATION.
 * Required by the Claim↔Effect Parity gate (`.claude/rules/quality-gates.md`).
 */
export const PROCUREMENT_FLOOR_WARNING =
  "The DC system requirement calculated here is below the IEEE 485 required capacity. The IEEE 485 figure is the procurement floor — do not procure below it.";

export const DISCLOSURE_NOTE: Record<Exclude<ParameterReadStatus, "read">, string> = {
  "not-read": REFERENCE_ONLY_NOTE,
  "checked-not-sized": CHECKED_NOT_SIZED_NOTE,
};

const COSMIC = "src/components/tools/CosmicIEEE485SizingCalculator.tsx";
const LEGACY = "src/components/tools/LegacyIEEE485SizingCalculator.tsx";
const PDF = "src/components/tools/IEEE485PDFReport.tsx";
const TILES = "src/components/tools/IEEE485ResultTiles.tsx";
// The calculation record, for the efficiency row's surfaces.
const CERT = "src/components/tools/IEEE485ComplianceCert.tsx";

/** Every `BATTERY_SPECS` / `INDUSTRY_FACTORS` field a customer surface renders or reads. */
export const DISPLAYED_PARAMETERS: readonly DisplayedParameter[] = [
  {
    key: "battery-specs.maxDOD",
    sourceExpression: "maxDOD",
    status: "checked-not-sized",
    surfaces: [COSMIC, TILES, LEGACY, PDF],
    basis: "ADR-018 (b.11); server/depth-of-discharge.ts; engine-ieee485.ts:829",
  },
  {
    key: "battery-specs.peukertN",
    sourceExpression: "peukertN",
    status: "not-read",
    // FB-2: PDF renders only the decoy `adjustedPeukertN`, never this field.
    surfaces: [COSMIC, LEGACY, TILES],
    basis: "zero non-comment occurrences in engine-ieee485.ts; engine-ieee485.ts:5-9",
  },
  {
    key: "industry-factors.additionalMargin",
    sourceExpression: "additionalMargin",
    status: "not-read",
    surfaces: [COSMIC, LEGACY],
    basis: "no importer of server/tables/industry-factors.ts outside itself; constants-public.ts:176",
  },
  {
    key: "battery-specs.agingFactor",
    sourceExpression: "agingFactor",
    status: "read",
    surfaces: [COSMIC, LEGACY],
    basis: "engine-ieee485.ts:734,737",
  },
  {
    key: "battery-specs.efficiency",
    sourceExpression: "effectiveEfficiency",
    status: "not-read",
    surfaces: [COSMIC, LEGACY, PDF, CERT],
    basis:
      "engine-ieee485.ts `effectiveEfficiency` — assigned from batterySpec.efficiency and returned for display; never read by the sizing arithmetic (ieee485-characterization.test.ts pins it)",
  },
  {
    key: "engine.temperatureMargin",
    sourceExpression: "tempMarginAdjustment",
    status: "not-read",
    surfaces: [COSMIC, LEGACY, PDF],
    basis:
      "useIEEE485CalculatorState.ts `tempMarginAdjustment` (hard-coded 1.0); engine-ieee485.ts computes and returns it, never applies it",
  },
  {
    key: "battery-specs.name",
    sourceExpression: "name",
    status: "read",
    // FB-2: PDF receives a pre-mapped `typeName` prop, never this field.
    surfaces: [COSMIC, LEGACY],
    basis: "engine-ieee485.ts:529,558-561",
  },
] as const;

/**
 * Declared fields asserting no numeric design value to a customer — either
 * unrendered, or rendered only as prose/context. Sprint 5 case 2's ledger.
 */
export const UNCLASSIFIED_FIELDS: readonly { key: string; reason: string }[] = [
  { key: "battery-specs.referenceTemp", reason: "absent from BATTERY_SPECS_DISPLAY; zero hits under src/components; not engine-read" },
  { key: "battery-specs.peukertTempCoef", reason: "absent from BATTERY_SPECS_DISPLAY; zero hits under src/components; not engine-read" },
  { key: "industry-factors.agingMultiplier", reason: "absent from INDUSTRY_FACTORS_DISPLAY; server-side only" },
  { key: "industry-factors.efficiencyRequirement", reason: "absent from INDUSTRY_FACTORS_DISPLAY; server-side only" },
  { key: "industry-factors.description", reason: "rendered, but names the sector as prose; asserts no numeric design value" },
  { key: "industry-factors.tempRange", reason: "rendered as an environmental hint, not presented as a sizing parameter" },
] as const;

/** Looks up the disclosure sentence for a key. Throws — never a silent default. */
export function disclosureFor(key: string): string {
  const row = DISPLAYED_PARAMETERS.find((p) => p.key === key);
  if (!row) {
    throw new Error(`disclosureFor: unknown DISPLAYED_PARAMETERS key "${key}"`);
  }
  if (row.status === "read") {
    throw new Error(`disclosureFor: "${key}" is a "read" row and has no disclosure sentence`);
  }
  return DISCLOSURE_NOTE[row.status];
}
