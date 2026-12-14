/**
 * EBATT-993 — the NiCd customer-surface copy and selectors. Client-safe: no
 * `server-only`, no Node builtin, no `@react-pdf` import and no sizing
 * arithmetic. The paid report, the Calculation Record and both calculators read
 * their NiCd strings from here so a wording change lands on every surface at
 * once.
 *
 * Claim ↔ effect (spec §2.4): every selector states only what the engine result
 * carries. "C5, 20 °C" is printed only when `capacityRatingBasis` is 5 hours at
 * 20 °C; the rating-factor sentence is chosen from the engine's own first note
 * (never a guess); "provisional" appears only when the engine emitted its
 * derating-source note. A stored pre-964 NiCd result carries none of the method
 * sentences, so `nicadResultCarriesMethod` is false and every surface keeps the
 * generic-estimate layout it was produced with.
 */
import type { IEEE485Result } from "./types";
import { IEEE485_ENGINE_VERSION } from "./constants-public";
import { readCapacityRatingBasis } from "./capacity-rating-basis";
import { GENERIC_ESTIMATE_LABEL } from "./ieee485-chemistry-scope";

/** The paid report's title and metadata title. */
export const NICAD_REPORT_TITLE =
  "NiCd Battery Sizing Report (IEEE Std 1115-2025 method)";
/** The Calculation Record's title. */
export const NICAD_RECORD_TITLE =
  "NiCd Battery Sizing Calculation Record (IEEE Std 1115-2025 method)";
/** The report's method-block heading. */
export const NICAD_METHOD_HEADING = "NiCd method — IEEE Std 1115-2025";
/** One sentence for the method that ran. */
export const NICAD_METHOD_SENTENCE =
  "Sized by the section method (6.5.3); the standard temperature is 20 °C and no credit is taken above it (6.3.2).";
/** The compact basis label, printed only when rateHours is 5 and refTempC is 20. */
export const NICAD_RATING_BASIS_LABEL = "C5, 20 °C";
/** The report's notes heading and the calculator's notes kicker. */
export const NICAD_COMPLIANCE_HEADING = "IEEE Std 1115-2025 Method Notes";
export const NICAD_COMPLIANCE_KICKER = "IEEE STD 1115-2025 · METHOD NOTES";
/** The calculator's worksheet heading and kicker. */
export const NICAD_WORKSHEET_HEADING = "IEEE Std 1115-2025 Section Worksheet";
export const NICAD_WORKSHEET_KICKER = "IEEE STD 1115-2025 · SECTION WORKSHEET";
/** The report's §3 lead and §4 footnote. */
export const NICAD_WORKSHEET_LEAD =
  "Per IEEE Std 1115-2025 6.5.3 (section method):";
export const NICAD_WORKSHEET_NOTE =
  "(IEEE Std 1115-2025 6.5.3: the battery is sized on the largest section total, not on the whole cycle).";
/** The calculator's result kicker. */
export const NICAD_RESULT_KICKER = "RESULT · NiCd · IEEE 1115";
/** The provenance block, in place of the generic out-of-scope sentence. */
export const NICAD_PROVENANCE_COPY =
  "Outside IEEE 485 scope — NiCd is sized by the IEEE Std 1115-2025 method " +
  "(ADR-081), so this result carries no IEEE 485 conformance claim.";
/** The report's §1.1 body. */
export const NICAD_TEMPERATURE_BASIS =
  "K_temp is the effective ratio of the temperature-derated section sum to the section sum at 20 °C. " +
  "Each period's term carries Tt for its own discharge time, from one manufacturer's published derating " +
  "by plate type, provisional for other makers (IEEE Std 1115-2025 6.3.2 and 6.5.3). At and above 20 °C Tt is 1.000 and no credit is taken.";
/** The report's four Engineering Notes bullets, in order. */
export const NICAD_ENGINEERING_NOTES: readonly string[] = [
  "IEEE Std 1115-2025 section method (6.5.3); the rating basis is stated in the method block above",
  "Temperature derating by plate type and discharge time (6.3.2); provisional where the cell maker's own data is not held",
  "Design margin and ageing per 6.3.3.2 and 6.3.3.4; the battery is assumed fully charged (6.3.3.3)",
  "No credit is taken above the 20 °C rating basis (6.3.2)",
];
/** The Calculation Record's Method bullets, in order. */
export const NICAD_METHOD_ITEMS: readonly string[] = [
  "Load profile analyzed by the IEEE Std 1115-2025 section method (6.5.3)",
  "Temperature treatment per 6.3.2, by discharge time; Tt is 1.000 at and above 20 °C",
  "Design margin applied per 6.3.3.2; state of charge assumed 100 % at the start (6.3.3.3)",
  "Ageing factor applied for end-of-life capacity per 6.3.3.4",
  "Constant-potential charging per 6.4; no separate correction claimed",
];
/** The voltage-window prefix without an IEEE 485 clause cite. */
export const NICAD_VOLTAGE_WINDOW_PREFIX = "Voltage-window check:";
/** The engine note prefix that identifies the printed-rows Kt basis (pinned to kt-nicad-derive.ts by test). */
export const NICAD_PRINTED_ROWS_PREFIX =
  "NiCd capacity rating factor from this product's own printed discharge table";
/** The opening bytes of both EBATT-964 method notes (table and datasheet wording). */
export const NICAD_METHOD_NOTE_PREFIX =
  "NiCd sizing uses the IEEE Std 1115-2025 section method";

/**
 * True only when the result carries the EBATT-964 method note. A stored NiCd
 * result from before that item keeps the generic-estimate layout; the surfaces
 * gate every NiCd branch on this, never on the chemistry string alone.
 */
export function nicadResultCarriesMethod(
  result: Pick<IEEE485Result, "complianceNotes"> | null | undefined,
): boolean {
  return (result?.complianceNotes ?? []).some((note) =>
    note.startsWith(NICAD_METHOD_NOTE_PREFIX),
  );
}

export function nicadReportTitle(draft: boolean): string {
  return draft ? `${NICAD_REPORT_TITLE} - Draft Evaluation` : NICAD_REPORT_TITLE;
}

export function nicadRecordTitle(): string {
  return NICAD_RECORD_TITLE;
}

/** "2026.09 — IEEE Std 1115-2025 NiCd method"; keeps the release token. */
export function nicadEngineVersionLabel(): string {
  const [release] = IEEE485_ENGINE_VERSION.split(" — ");
  return `${release} — IEEE Std 1115-2025 NiCd method`;
}

/** "C5, 20 °C" only for the printed-row basis; otherwise the field's own rate; "not recorded" when absent. */
export function nicadRatingBasisValue(
  result: Pick<IEEE485Result, "capacityRatingBasis">,
): string {
  const basis = readCapacityRatingBasis(result);
  if (basis === null) return "not recorded";
  if (basis.rateHours === 5 && basis.refTempC === 20) return NICAD_RATING_BASIS_LABEL;
  return `${basis.rateHours}-hour rate at ${basis.refTempC} °C`;
}

export function nicadRatingBasisLine(
  result: Pick<IEEE485Result, "capacityRatingBasis">,
): string {
  return `Rating basis: ${nicadRatingBasisValue(result)}.`;
}

/**
 * The rating-factor source, read from the engine's own first note. The
 * printed-rows arm is a prefix match; the table arm matches the owner label;
 * anything else is not recorded (never a guess).
 */
export function nicadKtBasisShort(
  result: Pick<IEEE485Result, "complianceNotes">,
): string {
  const first = result.complianceNotes[0] ?? "";
  if (first.startsWith(NICAD_PRINTED_ROWS_PREFIX)) {
    return "Capacity rating factor: this product's printed discharge rows where they are at or below the shipped generic factor (6.5.2, Annex C).";
  }
  if (first === GENERIC_ESTIMATE_LABEL) {
    return "Capacity rating factor: the shipped generic NiCd table, whose source is not recorded.";
  }
  return "Capacity rating factor: not recorded.";
}

/**
 * The calculator's method block. The temperature line says "provisional" only
 * when the engine emitted its derating-source note (below 20 °C).
 */
export function nicadMethodLines(
  result: Pick<IEEE485Result, "capacityRatingBasis" | "complianceNotes">,
): string[] {
  const lines = [
    "NiCd sizing follows IEEE Std 1115-2025: section method (6.5.3).",
    nicadRatingBasisLine(result),
    nicadKtBasisShort(result),
  ];
  const hasDerating = result.complianceNotes.some((note) =>
    note.startsWith("Provisional temperature derating"),
  );
  lines.push(
    hasDerating
      ? "Temperature derating by plate type and discharge time (6.3.2), from one manufacturer's manual: provisional. Confirm with the battery manufacturer."
      : "No temperature derating governs this result; no credit is taken above the 20 °C basis (6.3.2).",
  );
  return lines;
}
