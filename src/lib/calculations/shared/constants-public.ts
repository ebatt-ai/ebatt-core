/**
 * Public constants for eBatt.ai calculators.
 * Contains ONLY non-sensitive display data: names, labels, icons, colors.
 * NO proprietary formulas, correction factors, or engineering constants.
 *
 * Safe for client-side import.
 */

import { LFP_METHOD_VERSION, type LfpMethodVersion } from "./lithium-sizing-types";

// ============== IEEE 485 BATTERY TYPES (Display Data Only) ==============

export const BATTERY_TYPES_IEEE485 = [
  {
    id: "vrla" as const,
    name: "VRLA",
    description: "Valve Regulated Lead-Acid",
    icon: "\uD83D\uDD0B",
    bgColor: "from-blue-600/30 to-blue-800/20",
    borderColor: "border-blue-500/50",
    selectedBg: "bg-blue-500/30",
  },
  {
    id: "vla" as const,
    name: "VLA (Flooded)",
    description: "Vented Lead-Acid",
    icon: "\u26A1",
    bgColor: "from-green-600/30 to-green-800/20",
    borderColor: "border-green-500/50",
    selectedBg: "bg-green-500/30",
  },
  {
    id: "lithium" as const,
    name: "Lithium-Ion",
    description: "High efficiency, long life",
    icon: "\uD83D\uDD0C",
    bgColor: "from-amber-600/30 to-amber-800/20",
    borderColor: "border-amber-500/50",
    selectedBg: "bg-amber-500/30",
  },
  {
    id: "nicad" as const,
    name: "NiCad",
    description: "Nickel-Cadmium industrial",
    icon: "\u267B\uFE0F",
    bgColor: "from-purple-600/30 to-purple-800/20",
    borderColor: "border-purple-500/50",
    selectedBg: "bg-purple-500/30",
  },
] as const;

// ============== IEEE 485 INDUSTRY PROFILES (Display Data Only) ==============

export const INDUSTRY_PROFILES = [
  { id: "dataCenter", name: "Data Center", icon: "\uD83D\uDDA5\uFE0F", description: "Data Center & IT Infrastructure", criticality: "CRITICAL" },
  { id: "telecom", name: "Telecommunications", icon: "\uD83D\uDCE1", description: "Telecommunications", criticality: "CRITICAL" },
  { id: "healthcare", name: "Healthcare", icon: "\uD83C\uDFE5", description: "Healthcare Facilities", criticality: "CRITICAL" },
  { id: "industrial", name: "Industrial", icon: "\uD83C\uDFED", description: "Industrial Process Control", criticality: "HIGH" },
  { id: "switchgear", name: "Switchgear", icon: "\u26A1", description: "Switchgear & Protection Systems", criticality: "CRITICAL" },
  { id: "solarResidential", name: "Solar - Residential", icon: "\uD83C\uDFE0", description: "Solar PV - Residential", criticality: "MEDIUM" },
  { id: "solarCommercial", name: "Solar - Commercial", icon: "\uD83C\uDFE2", description: "Solar PV - Commercial", criticality: "HIGH" },
  { id: "windFarm", name: "Wind Farm", icon: "\uD83D\uDCA8", description: "Wind Farm Storage", criticality: "HIGH" },
  { id: "rapsRemote", name: "RAPS - Remote", icon: "\uD83C\uDFD4\uFE0F", description: "RAPS - Remote Communities", criticality: "CRITICAL" },
  { id: "rapsMining", name: "RAPS - Mining", icon: "\u26CF\uFE0F", description: "RAPS - Mining Sites", criticality: "HIGH" },
  { id: "microGrid", name: "Microgrid", icon: "\uD83D\uDD0B", description: "Microgrid Systems", criticality: "HIGH" },
  { id: "hybridPower", name: "Hybrid Power", icon: "\uD83D\uDD04", description: "Hybrid Power Systems", criticality: "HIGH" },
] as const;

// Standard system voltages by industry (not proprietary — based on industry standards)
export const STANDARD_VOLTAGES: Record<string, number[]> = {
  dataCenter: [48, 108, 110, 120, 220, 380],
  telecom: [12, 24, 48, 108, 110, 120],
  healthcare: [24, 48, 108, 110, 120, 220],
  industrial: [24, 48, 108, 110, 120, 220, 380],
  switchgear: [24, 48, 108, 110, 120, 125, 220],
  solarResidential: [12, 24, 48],
  solarCommercial: [48, 108, 110, 120, 220, 380, 600],
  windFarm: [108, 110, 120, 220, 380, 600, 800],
  rapsRemote: [12, 24, 48, 108, 110, 120, 240],
  rapsMining: [108, 110, 120, 220, 380, 600, 1000],
  microGrid: [48, 108, 110, 120, 220, 380, 600],
  hybridPower: [48, 108, 110, 120, 220, 380, 600],
};

// Chart colors for load profile visualization
export const LOAD_COLORS = [
  "#06b6d4", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444",
  "#3b82f6", "#ec4899", "#14b8a6", "#f97316", "#6366f1",
  "#84cc16", "#a855f7",
];

// ============== H2 VENTING BATTERY TYPES (Display Data Only) ==============

export const BATTERY_TYPES_H2 = [
  {
    id: "VRLA" as const,
    name: "VRLA (Valve Regulated Lead Acid)",
    shortName: "VRLA AGM/Gel",
    description: "Sealed, low gas emission",
    icon: "\u26A1",
    bgColor: "from-cyan-600/30 to-cyan-800/20",
    borderColor: "border-cyan-500/50",
    selectedBg: "bg-cyan-500/30",
  },
  {
    id: "VLA" as const,
    name: "VLA (Vented Lead Acid)",
    shortName: "Flooded Lead-Acid",
    description: "Vented, highest gas emission",
    icon: "\uD83D\uDD0B",
    bgColor: "from-amber-600/30 to-amber-800/20",
    borderColor: "border-amber-500/50",
    selectedBg: "bg-amber-500/30",
  },
  {
    id: "NiCad" as const,
    name: "NiCad (Nickel Cadmium)",
    shortName: "Nickel-Cadmium",
    description: "Industrial, moderate gassing",
    icon: "\u267B\uFE0F",
    bgColor: "from-emerald-600/30 to-emerald-800/20",
    borderColor: "border-emerald-500/50",
    selectedBg: "bg-emerald-500/30",
  },
] as const;

// H2 Venting cell voltages (standard physics, not proprietary)
export const H2_CELL_VOLTAGES: Record<string, number> = {
  VRLA: 2.0,
  VLA: 2.0,
  NiCad: 1.2,
};

// Charging method display data
export const CHARGING_METHODS = [
  {
    id: "Float" as const,
    name: "Float Charging",
    description: "Continuous trickle charge for standby",
    icon: "\u26A1",
    bgColor: "from-emerald-600/30 to-emerald-800/20",
    borderColor: "border-emerald-500/50",
    selectedBg: "bg-emerald-500/30",
  },
  {
    id: "Boost" as const,
    name: "Boost Charging",
    description: "High-rate equalization charge",
    icon: "\uD83D\uDD25",
    bgColor: "from-amber-600/30 to-amber-800/20",
    borderColor: "border-amber-500/50",
    selectedBg: "bg-amber-500/30",
  },
] as const;

// ============== IEEE 485 BATTERY SPECS (Display Subset Only) ==============
// These values are already visible in the calculator UI.
// The full engineering specs (used in calculations) are in server/tables/battery-specs.ts.

export const BATTERY_SPECS_DISPLAY: Record<
  string,
  {
    name: string;
    agingFactor: number;
    maxDOD: number;
    peukertN: number;
    efficiency: number;
  }
> = {
  vrla: { name: "VRLA", agingFactor: 1.25, maxDOD: 0.7, peukertN: 1.15, efficiency: 0.95 },
  vla: { name: "VLA (Flooded)", agingFactor: 1.25, maxDOD: 0.8, peukertN: 1.12, efficiency: 0.93 },
  lithium: { name: "Lithium-Ion", agingFactor: 1.1, maxDOD: 0.9, peukertN: 1.05, efficiency: 0.98 },
  nicad: { name: "NiCad", agingFactor: 1.2, maxDOD: 0.85, peukertN: 1.08, efficiency: 0.92 },
};

// ============== IEEE 485 INDUSTRY FACTORS (Display Subset Only) ==============
// Descriptions, temp ranges, and margins already visible in the calculator UI.
// The full engineering factors (used in calculations) are in server/tables/industry-factors.ts.

export const INDUSTRY_FACTORS_DISPLAY: Record<
  string,
  {
    description: string;
    tempRange: { min: number; max: number; optimal: number };
    additionalMargin: number;
  }
> = {
  dataCenter: { description: "Data Center & IT Infrastructure", tempRange: { min: 20, max: 25, optimal: 22 }, additionalMargin: 1.15 },
  telecom: { description: "Telecommunications", tempRange: { min: 15, max: 30, optimal: 25 }, additionalMargin: 1.1 },
  healthcare: { description: "Healthcare Facilities", tempRange: { min: 18, max: 28, optimal: 23 }, additionalMargin: 1.2 },
  industrial: { description: "Industrial Process Control", tempRange: { min: 10, max: 35, optimal: 25 }, additionalMargin: 1.05 },
  switchgear: { description: "Switchgear & Protection Systems", tempRange: { min: 5, max: 40, optimal: 25 }, additionalMargin: 1.25 },
  solarResidential: { description: "Solar PV - Residential", tempRange: { min: -10, max: 45, optimal: 25 }, additionalMargin: 1.1 },
  solarCommercial: { description: "Solar PV - Commercial", tempRange: { min: -10, max: 45, optimal: 25 }, additionalMargin: 1.15 },
  windFarm: { description: "Wind Farm Storage", tempRange: { min: -20, max: 45, optimal: 25 }, additionalMargin: 1.2 },
  rapsRemote: { description: "RAPS - Remote Communities", tempRange: { min: -20, max: 50, optimal: 25 }, additionalMargin: 1.3 },
  rapsMining: { description: "RAPS - Mining Sites", tempRange: { min: -10, max: 50, optimal: 25 }, additionalMargin: 1.25 },
  microGrid: { description: "Microgrid Systems", tempRange: { min: -10, max: 45, optimal: 25 }, additionalMargin: 1.2 },
  hybridPower: { description: "Hybrid Power Systems", tempRange: { min: -15, max: 45, optimal: 25 }, additionalMargin: 1.25 },
};

/**
 * Convert a design-margin multiplier (e.g. 1.15) to its display percent (15).
 * Rounds to one decimal place so IEEE-754 noise (1.15 - 1 = 0.14999999999999991)
 * never reaches the UI, while user-typed fractional percents like 12.5 survive.
 * Display-boundary only — the wire format stays the multiplier string.
 */
export function marginFactorToPercent(factor: number): number {
  return Math.round((factor - 1) * 1000) / 10;
}

// Ventilation type display data
export const VENTILATION_TYPES = [
  {
    id: "Natural" as const,
    name: "Natural Ventilation",
    description: "Passive airflow via apertures only",
    icon: "\uD83C\uDF2C\uFE0F",
    bgColor: "from-sky-600/30 to-sky-800/20",
    borderColor: "border-sky-500/50",
    selectedBg: "bg-sky-500/30",
  },
  {
    id: "Hybrid" as const,
    name: "Hybrid Ventilation",
    description: "Natural + forced fan system",
    icon: "\uD83D\uDD04",
    bgColor: "from-violet-600/30 to-violet-800/20",
    borderColor: "border-violet-500/50",
    selectedBg: "bg-violet-500/30",
  },
] as const;

// ============== IEEE 485 ACCURACY NOTICE (customer-facing) ==============

/**
 * Customer-facing note on what the IEEE 485 capacity rating factor (Kt) rests on,
 * shown on the calculator page, the paid PDF, the Calculation Record, the exported
 * single-line diagram and the two AI result cards.
 *
 * Single source of truth so the wording cannot drift between surfaces.
 *
 * HISTORY. This constant previously warned of two measured sizing defects. Both are
 * closed: #697 (single-section duty-cycle evaluation) closed 2026-09-12, and #700
 * (capacity-rating curves flatter than manufacturer data) closed 2026-09-12 as
 * fixed-for-VRLA, with live production pins recorded in
 * docs/ops/2026-09-12-ieee485-benchmark-and-atlas-disposition.md §1. The
 * characterization baselines were re-pinned to the corrected values (C2 954→1002,
 * D2 84→77).
 *
 * RESIDUAL, and why this notice still exists: for NiCd the factor is the selected
 * product's own printed discharge rows where eBatt holds them, capped at a generic
 * table not validated against manufacturer data (tracked in #924), and NiCd is
 * sized by the IEEE Std 1115-2025 method, outside IEEE 485's scope entirely.
 * Lithium left that residual when
 * ADR-077 / LFP-1 replaced the Kt table for lithium (EBATT-912), so the body no
 * longer names it (EBATT-913). EBATT-804
 * removed VLA from that residual: VLA sizing now resolves a conservative
 * envelope over the measured EverExceed OPzS discharge range (one
 * manufacturer's range), or the selected product's own datasheet, so the old
 * "VLA is an unvalidated generic guess" wording became false.
 *
 * There is deliberately NO removal condition here. The previous one ("remove only
 * when both issues are closed AND the baselines have been re-pinned") was satisfied
 * on 2026-09-12 and went on constraining nothing while the copy it guarded stayed
 * false for the defect it described. A condition that can be discharged silently is
 * how this notice rotted; #924 is the tracker, not a comment.
 */
export const IEEE485_ACCURACY_NOTICE = {
  heading: "Basis of the capacity rating factor",
  body:
    "VRLA and VLA sizing uses a conservative capacity rating factor derived from " +
    "measured manufacturer discharge data in the eBatt catalogue (for VLA, a single " +
    "manufacturer's OPzS range), or the selected product's own datasheet where its " +
    "measured range covers the duty. " +
    "For NiCd the factor is the selected product's own printed discharge table where " +
    "eBatt holds it, capped at a generic table that is not validated against manufacturer " +
    "data; NiCd is sized by the IEEE Std 1115-2025 method, outside the scope of IEEE 485. " +
    "Have results independently verified before relying on them for procurement.",
} as const;

// ============== LFP-1 RESULT LABELS (ADR-077) ==============

/**
 * EBATT-BUGFIX-3044 — the method a lithium result is sized by. IEEE 485-2020
 * covers lead-acid only (clause 1); no published IEEE or IEC standard defines a
 * lithium sizing method, and IEEE P3163 is an unpublished draft that must not
 * be cited.
 *
 * The switch is ALWAYS the result's `lithiumSizing` block, never the chemistry
 * string (ADR-077; EBATT-912 §9.4). A saved pre-LFP-1 lithium result has no
 * block and keeps its old labels.
 */
export const LFP1_METHOD_NAME = "LFP-1";
export const LFP1_STANDARD_LABEL = `${LFP1_METHOD_NAME} (eBatt method, ADR-077)`;
export const LFP1_KICKER_LABEL = `${LFP1_METHOD_NAME} · BATTERY SIZING`;

/**
 * The lithium caveat's approved copy, moved here from
 * `IEEE485LithiumReportSection.tsx` by EBATT-BUGFIX-3047 so the paid PDF section
 * and every result-surface notice share one copy. `LFP_METHOD_NOTES` is the
 * reference's four notes, quoted verbatim from ethospower.ai master
 * `src/lib/lithium/capacity-report.ts:47-52` (operator amendment B1); they are
 * not eBatt's own copy. The section re-exports both names unchanged.
 */
export const LFP_SCOPE_LINE =
  "Sizes one standby discharge from full charge. It does not size daily cycling (BESS, RAPS), recharge time or cycle life.";

/** The reference's four notes, verbatim (operator amendment B1). */
export const LFP_METHOD_NOTES: readonly string[] = [
  "Usable capacity is the share the load can draw at these rates before the BMS or the load's minimum voltage ends the discharge.",
  "Take usable capacity, cold capacity, end of life, the minimum discharge temperature and every current rating from the manufacturer. The defaults are typical figures, not a datasheet.",
  "Check the bus voltage during the last load against the supplier's discharge curve.",
  "To compare this result with another calculator, compare the factors first. A different end-of-life figure or design margin changes the answer in direct proportion.",
];

/**
 * EBATT-BUGFIX-3047 — the caveat an LFP-1 result must show wherever its capacity
 * figure is rendered. Built from the approved PDF copy, never retyped, plus the
 * procurement sentence the IEEE notice also carries. No IEEE, IEC or P3163
 * citation: none of those standards defines the LFP-1 method (ADR-077).
 */
export const LFP1_ACCURACY_NOTICE = {
  heading: "Basis of the LFP-1 sizing",
  body: [
    LFP_SCOPE_LINE,
    LFP_METHOD_NOTES[1],
    "Have results independently verified before relying on them for procurement.",
  ].join(" "),
} as const;

/** EBATT-938 — the standard label of the version a result was actually sized by. */
export function lfpStandardLabel(version: LfpMethodVersion): string {
  return `${version} (eBatt method, ADR-077)`;
}

/**
 * The standard tag for the battery type currently selected. VRLA/VLA are sized
 * by IEEE 485; NiCd by IEEE Std 1115-2025 (ADR-081); lithium by the LFP method
 * (ADR-077), labelled with `lfpVersion` (the version the engine will write,
 * `LFP_METHOD_VERSION`, unless a caller passes a result's own version).
 */
export function standardTagForBatteryType(
  batteryType: string,
  lfpVersion: LfpMethodVersion = LFP_METHOD_VERSION,
): string {
  const type = batteryType.trim().toLowerCase();
  if (type === "nicad") return "IEEE 1115-2025";
  if (type === "lithium") return lfpStandardLabel(lfpVersion);
  return "IEEE 485-2020";
}

/** EBATT-938 — the calculator/AI-card kicker of the result's own method version. */
export function lfpKickerLabel(version: LfpMethodVersion): string {
  return `${version} · BATTERY SIZING`;
}

/** EBATT-938 — the caveat for the result's own method version; body is shared approved copy. */
export function lfpAccuracyNotice(version: LfpMethodVersion): { heading: string; body: string } {
  return { heading: `Basis of the ${version} sizing`, body: LFP1_ACCURACY_NOTICE.body };
}

/**
 * EBATT-424 §3.6 / PRD §10.1.4 — identifies the calculation engine that produced a
 * Calculation Record, so a record that circulates detached from the app still says
 * what computed it.
 *
 * Hand-maintained: bump when engine BEHAVIOUR changes, not on claim-only edits.
 * There is no in-repo version source of truth (EBATT-424 plan §2.7); this constant
 * is the single place the scheme can be revised.
 *
 * 2026.08 → 2026.09 (EBATT-483). The bump is owed to four EARLIER specs whose
 * engine behaviour changed while this string stood still — EBATT-448, EBATT-455,
 * EBATT-457 and EBATT-461 — not to EBATT-483, which is itself claim-only and moves
 * no number. That four behaviour changes could land without touching this constant
 * is the coverage gap §8.2 records: the version is a row VALUE, and the Calculation
 * Record's derived oracle only proves row PARAMETER names.
 */
export const IEEE485_ENGINE_VERSION = "2026.09 — IEEE 485-2020 duty-cycle method";

/**
 * EBATT-424 §3.4/§3.5, A4 — Kt provenance and the corrected clause cites, stated
 * ONCE. The engine emits them into `complianceNotes`, the Calculation Record
 * renders them, and `scripts/verify-ebatt-424-provenance-runtime.ts` asserts them.
 * Sharing rather than retyping is the point: §2.2 faults the old design for
 * duplicating a literal across surfaces, and a retyped probe literal "would only
 * ever be compared against itself" (verify-ebatt-416-provenance-runtime.ts:20-22).
 *
 * `Annex A Table A.1` DOES NOT EXIST — for any chemistry
 * (docs/references/IEEE485-SOURCES.md:39-57). §6.4.3 is Kt's METHOD clause and it
 * says the values "are obtained from battery manufacturers"; the values' source is
 * named per tier, not here (EBATT-782). Do NOT reintroduce a per-chemistry
 * branch that keeps the annex on the lead-acid arm: that is the retracted A4
 * written in code (EBATT-424 §6, §7 A4).
 *
 * This module has zero imports and is client-safe, so the server-only engine, the
 * React-PDF document and a plain `tsx` probe can all read the same literal.
 */
export const IEEE485_METHOD_NOTE =
  "Method: IEEE Std 485-2020 §6 duty-cycle method.";

/**
 * EBATT-782 (#714, ruling F): Kt's METHOD clause, which every in-scope Kt note opens with.
 * ADR-016 (j.ii) lets `vrla` and `vla` carry the method; the values' source is named per
 * tier by `ktProvenanceNote` (ieee485-rating-basis.ts). The PDF's Engineering Notes bullet
 * prints this clause alone, so it names no data source.
 */
export const IEEE485_KT_PROVENANCE_PREFIX =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3";

/** The generic per-chemistry table (the table tier). Its origin is unrecorded (ADR-016 (l)). */
export const IEEE485_KT_SOURCE_TABLE =
  "the generic per-chemistry table, whose source is not recorded";

/** The envelope tier: a conservative bound over the catalogue's measured series. */
export const IEEE485_KT_SOURCE_ENVELOPE =
  "the conservative class envelope derived from the measured discharge series in the eBatt catalogue";

/** The datasheet tier: the selected product's own measured curve. */
export const IEEE485_KT_SOURCE_DATASHEET =
  "this product's own measured datasheet discharge curve";

/** Appended after the source list when the governing section used more than one tier. */
export const IEEE485_KT_SOURCE_MIXED_SUFFIX =
  ", each for some periods of the governing section";

/** Design margin — §6.3.3 per IEEE485-SOURCES.md, superseding the old "Section 5.2". */
export const IEEE485_DESIGN_MARGIN_CLAUSE = "§6.3.3";

/** Temperature correction — §6.3.2 per IEEE485-SOURCES.md, superseding "Section 5.3". */
export const IEEE485_TEMPERATURE_CLAUSE = "§6.3.2";

/**
 * Aging factor — §6.3.4 per IEEE485-SOURCES.md:153-158. DISTINCT FROM
 * IEEE485_DESIGN_MARGIN_CLAUSE: §6.3.3 sizes the design margin, §6.3.4 the aging
 * factor, and a surface that gives one clause for both misattributes the aging
 * factor. That is exactly what IEEE485PDFReport.tsx shipped between EBATT-436 and
 * EBATT-464 — see EBATT-425 SPEC §4.2, which predicted it. Do not merge these two
 * constants, and do not render them from one sentence.
 */
export const IEEE485_AGING_CLAUSE = "§6.3.4";

/**
 * Kt's METHOD clause — §6.4.3 per IEEE485-SOURCES.md:39-57. Annex A is
 * informative, lead-acid only, and is not Kt's authority for any chemistry
 * (see the note above). Bare clause form for surfaces that supply their own
 * sentence; IEEE485_KT_PROVENANCE_PREFIX is the method clause every in-scope Kt
 * note opens with.
 */
export const IEEE485_KT_CLAUSE = "§6.4.3";

/**
 * The Calculation Record's system-parameters row label. One value, every chemistry.
 *
 * EBATT-496: this row's VALUE is `temperatureFactors.Kt`, the temperature
 * correction factor (§6.3.2 + Table 1), not the capacity rating factor. The
 * old label attached the symbol `Kt` and the §6.4.3 citation to the wrong
 * quantity. `Kt` is reserved for the capacity rating factor, which this
 * document reports separately as "Kt (h) of the largest term" from `result.worstCaseKt`.
 * The constant NAME is retained deliberately, to keep the blast radius of this
 * relabel at one string.
 */
export const IEEE485_KT_BASIS_LABEL =
  "Temperature Correction Factor (IEEE 485-2020 §6.3.2)";

/**
 * EBATT-437 / ADR-015 D2 — what a duty-cycle table prints for a period that lies
 * OUTSIDE the governing section `S*`.
 *
 * The engine zeroes `timeToEnd` / `Kt` / `cellSizeContribution` /
 * `cumulativeCellSize` for `P > S*` because no term exists there, but rendering
 * those zeros asserts a computed value of zero — indistinguishable from a
 * genuine zero-valued term inside the section, which is exactly the ambiguity
 * D2 exists to remove. This is an EM DASH (U+2014), and it is one exported
 * symbol rather than three literals so the three surfaces (the paid PDF, the
 * Cosmic calculator, the Legacy calculator) cannot drift onto `-`, `--` or
 * `&mdash;`, and so Sprint 5's caption guard can pin a single glyph.
 *
 * NOT selected by `value === 0` — always by position (`periodNumber > S*`).
 * A zero-valued term INSIDE the section is real and must print as a number.
 */
export const IEEE485_OUT_OF_SECTION_CELL = "—";
