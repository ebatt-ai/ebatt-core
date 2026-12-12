/**
 * /trust/en-50272-2 content (EBATT-823). Typed data only: Workers have no filesystem access
 * (CLAUDE.md Core Rule 6) and docs/ is not bundled, so the page cannot read the PRD at request time.
 * src/__tests__/app/en50272-page.test.tsx pins every row.
 *
 * Pure data: no React import, no "use client", no filesystem API and no server-scoped module. Each
 * exported string sits on ONE source line because the superlative guard
 * (src/__tests__/guards/no-superlative-claims.test.ts) scans src/ line by line.
 *
 * The disclosure wording is imported from the client-safe copy module so this page can never drift
 * from the words the calculator, the PDF report and the certificate print.
 */
import {
  APERTURE_FLOOR_NOTE,
  SAFETY_DISTANCE_CAVEAT,
  SAFETY_DISTANCE_LABEL,
  STACK_EFFECT_NOTE,
  VERIFICATION_CLAIM,
} from "@/lib/calculations/shared/h2-venting-copy";

export interface ClauseRow {
  element: string;
  clause: string;
  status: string;
}

export interface Disclosure {
  label: string;
  text: string;
}

export interface WorkedCase {
  id: string;
  battery: string;
  charge: string;
  cells: string;
  capacity: string;
  gasCurrent: string;
  q: string;
  aperture: string;
  distance: string;
  /** Q and A as production returned them before #2587, at main@ee615447d. */
  beforeFix: string;
  /** The live capture of 26 November 2026. */
  production: string;
}

export const PAGE_TITLE =
  "EN 50272-2:2001 verification: the hydrogen venting calculator";

/** Amendment 6: Sprint 2 adds the case wording now that the case table ships. P04 appends the badge claim. */
export const PAGE_LEDE =
  "The clause map behind the figures the hydrogen venting calculator prints, the ten worked cases the engine is checked against, and the disclosures for what eBatt does beyond the standard. " + VERIFICATION_CLAIM;

/** Amendment 2: the second sentence ends exactly as amended. */
export const SCOPE_PARAGRAPH =
  "This page covers the EN 50272-2:2001 hydrogen venting calculator at /tools/hydrogen-venting-calculator. It does not cover the separate ventilation panel inside the IEEE 485 battery sizing calculator, which uses a different engine and is not audited here.";

export const HEADING_CLAUSE_MAP = "The clause map";

/** Amendment 1: replaces the spec's "names that edition" sentence. */
export const CLAUSE_MAP_INTRO =
  "Each row below is pinned to a clause of EN 50272-2:2001 or marked as eBatt's own method. The calculator also prints figures derived from these, the equivalent opening diameter 2·√(A/π) and air changes per hour, Q over the net room volume; they rest on no clause.";

export const CLAUSE_MAP_COLUMNS = ["Engine element", "Clause", "Status after this programme"] as const;

export const CLAUSE_MAP_CAPTION =
  "Each engine element, the EN 50272-2:2001 clause it rests on, and how it stands after this programme";

/** Cell text is plain, with Unicode superscripts only: the runtime probe searches the served HTML. */
export const CLAUSE_MAP: readonly ClauseRow[] = [
  { element: "0.05 coefficient (v · q · s = 24 · 0.42·10⁻³ · 5)", clause: "8.2", status: "matches" },
  { element: "Q = 0.05 · n · I_gas · C_rt · 10⁻³ m³/h", clause: "8.2", status: "matches" },
  { element: "Table 1 gas-evolution currents, six values", clause: "Table 1", status: "matches (EBATT-BUGFIX-2587 live)" },
  { element: "A = 28 · Q", clause: "8.3", status: "matches" },
  { element: "100 cm² minimum free area", clause: "no clause", status: "eBatt's own floor, disclosed below" },
  { element: "C_rt basis", clause: "8.2", status: "C10 at 1.80 V/cell for lead-acid, C5 at 1.00 V/cell for NiCd" },
  { element: "Qh2, the display-only hydrogen generation figure", clause: "8.2 (q)", status: "includes f_s = 5 and is labelled so" },
  { element: "Stack-effect aperture", clause: "no clause", status: "eBatt method, shown alongside the cl. 8.3 figure" },
  { element: "Safety distance d", clause: "8.7, Annex B", status: "computed and labelled, N = 1" },
  { element: "I_gas halving for recombination vent plugs", clause: "8.2", status: "not modelled" },
  { element: "Charger characteristic and fault-current sizing", clause: "8.5, 8.6", status: "not modelled" },
];

export const HEADING_CASES = "The ten worked cases";

/** Amendment 3: the clause list names 8.7 with Annex B. */
export const CASES_INTRO =
  "Ten cases were computed by hand from cl. 8.2, cl. 8.3, cl. 8.7 with Annex B, and the gas-evolution values of Table 1, then run against the engine.";

/** Amendment 4: two production columns replace the single one. */
export const CASE_COLUMNS = [
  "Case", "Battery", "Charge", "Cells", "C_rt (Ah)", "I_gas (mA/Ah)",
  "Q (m³/h)", "A reported (cm²)", "d, N = 1 (mm)",
  "Q and A before #2587 (main@ee615447d)",
  "Production 26 Nov 2026 (live 23101fcd7e3f)",
] as const;

export const CASE_TABLE_CAPTION =
  "The ten worked cases, their expected values and the production capture of 26 November 2026";

/** Amendment 5: the four statements, in this order. */
export const CASES_NOTE =
  "The first capture compared Q and A only. EBATT-822 added d. With issue #2587 and EBATT-822 live, leg 3940 ran against production on 26 November 2026, and all ten cases matched on Q, A and d. Leg 3940 runs the same probe against a Workers preview in runtime-acceptance CI.";

/** Cell text is plain: every numeric cell agrees with scripts/verify-en50272-worked-cases.ts:62-73. */
export const WORKED_CASES: readonly WorkedCase[] = [
  { id: "W01", battery: "VRLA", charge: "Float", cells: "24", capacity: "100", gasCurrent: "1", q: "0.12", aperture: "100", distance: "134", beforeFix: "match", production: "Q, A and d match" },
  { id: "W02", battery: "VRLA", charge: "Float", cells: "120", capacity: "200", gasCurrent: "1", q: "1.2", aperture: "100", distance: "168", beforeFix: "match", production: "Q, A and d match" },
  { id: "W03", battery: "VRLA", charge: "Boost", cells: "240", capacity: "500", gasCurrent: "8", q: "48.0", aperture: "1344", distance: "457", beforeFix: "match", production: "Q, A and d match" },
  { id: "W04", battery: "VLA", charge: "Float", cells: "60", capacity: "1000", gasCurrent: "5", q: "15.0", aperture: "420", distance: "492", beforeFix: "match", production: "Q, A and d match" },
  { id: "W05", battery: "VLA", charge: "Float", cells: "120", capacity: "3000", gasCurrent: "5", q: "90.0", aperture: "2520", distance: "710", beforeFix: "match", production: "Q, A and d match" },
  { id: "W06", battery: "VLA", charge: "Boost", cells: "24", capacity: "100", gasCurrent: "20", q: "2.4", aperture: "100", distance: "363", beforeFix: "match", production: "Q, A and d match" },
  { id: "W07", battery: "VLA", charge: "Boost", cells: "104", capacity: "1360", gasCurrent: "20", q: "141.44", aperture: "3960.32", distance: "866", beforeFix: "match", production: "Q, A and d match" },
  { id: "W08", battery: "NiCad", charge: "Float", cells: "92", capacity: "200", gasCurrent: "5", q: "4.6", aperture: "128.8", distance: "288", beforeFix: "match", production: "Q, A and d match" },
  { id: "W09", battery: "NiCad", charge: "Boost", cells: "92", capacity: "200", gasCurrent: "50", q: "46.0", aperture: "1288", distance: "620", beforeFix: "Q 18.4, A 515.2", production: "Q, A and d match" },
  { id: "W10", battery: "NiCad", charge: "Boost", cells: "10", capacity: "10", gasCurrent: "50", q: "0.25", aperture: "100", distance: "229", beforeFix: "Q 0.1, A 100", production: "Q, A and d match" },
];

export const HEADING_DISCLOSURES = "What is not the standard's";

export const DISCLOSURES: readonly Disclosure[] = [
  { label: "100 cm² floor", text: APERTURE_FLOOR_NOTE },
  { label: "Stack-effect aperture", text: STACK_EFFECT_NOTE },
  { label: "Safety distance d and N", text: `${SAFETY_DISTANCE_LABEL}. ${SAFETY_DISTANCE_CAVEAT}` },
];

export const HEADING_NOT_MODELLED = "What the calculator does not model";

export const NOT_MODELLED: readonly string[] = [
  "cl. 8.2: the reduction of the gas-evolution current allowed for recombination vent plugs.",
  "cl. 8.5: taper and other charger characteristics.",
  "cl. 8.6: sizing for a fault condition on the maximum charger current.",
  "IEC 62485-2:2018, the successor edition.",
];

export const NOT_MODELLED_NOTE =
  "The first three are either conservative in the direction they err or outside the calculator's inputs; they are listed so a reader can see where the calculator stops.";
