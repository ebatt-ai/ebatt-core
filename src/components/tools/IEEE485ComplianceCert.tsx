/**
 * IEEE 485-2020 Battery Sizing Calculation Record — single-page PDF.
 * Reports the duty-cycle sizing calculation and the assumptions it rests on.
 * Uses shared Sprint 1 building blocks (ReportHeader/Footer/Section/Table).
 *
 * EBATT-043 Sprint 3, Phase 1.
 * EBATT-424 Sprint 1: genre change — this document reports a calculation, it
 * does not certify conformance. See docs/prds/IEEE485-DCSC-RELATIONSHIP.md §10.1.
 */
import React from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import { ReportHeader, ReportFooter, ReportSection, ReportTable } from '@/lib/reports/components';
import { CALCULATION_RECORD_TITLE } from '@/lib/reports/calculation-record-naming';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import {
  IEEE485_ACCURACY_NOTICE,
  IEEE485_AGING_CLAUSE,
  IEEE485_ENGINE_VERSION,
  IEEE485_KT_BASIS_LABEL,
  IEEE485_OUT_OF_SECTION_CELL,
  marginFactorToPercent,
} from '@/lib/calculations/shared/constants-public';
import { SIZING_PROVENANCE_COPY, SIZING_PROVENANCE_HEADING, ktBasisRowValue } from '@/lib/calculations/shared/sizing-provenance';
import { KT_HOURS_DECIMALS, LARGEST_TERM_KT_HOURS_LABEL, worstCaseKtHours } from '@/lib/calculations/shared/kt-hours';
import {
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_RECORD_TITLE,
  GENERIC_METHOD_ITEMS,
  engineVersionLabel,
  reportCarriesIeee485Attribution,
} from '@/lib/calculations/shared/ieee485-chemistry-scope';
import {
  NICAD_METHOD_ITEMS,
  nicadEngineVersionLabel,
  nicadKtBasisShort,
  nicadRatingBasisValue,
  nicadRecordTitle,
  nicadResultCarriesMethod,
} from '@/lib/calculations/shared/nicad-surfaces';
import { IEEE485RatingBasisPdf } from './IEEE485RatingBasisPdf';
import { IEEE485ChargeCompensationPdf } from './IEEE485ChargeCompensationPdf';
import { IEEE485LithiumReportSection, lithiumRecordTitle } from './IEEE485LithiumReportSection';
import { TEMPERATURE_INPUT_LABEL } from '@/lib/calculations/shared/temperature-basis-copy';
import { REFERENCE_ONLY_TAG } from '@/lib/calculations/shared/reference-only-parameters';
import type { SharedReportMetadata, ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
import type { IEEE485PDFReportProps } from '@/generated/types';
import type { IEEE485Result } from '@/lib/calculations/shared/types';

/* ─── Props ─── */

/**
 * #1987: the result the Calculation Record prints. The design-package compiler
 * rebuilds it from a stored `sizing_result_json` record, which may predate a
 * field. The five fields below are optional HERE ONLY, so an absent stored value
 * reaches `buildSizingResultsRows` as `undefined` and prints NOT_RECORDED, never
 * a default. `IEEE485Result` itself (the engine and API contract) is unchanged.
 */
type StoredOptionalField =
  | 'worstCaseKt'
  | 'worstCaseKtPeriod'
  | 'peakToAverageRatio'
  | 'avgCurrent'
  | 'periods';
export type CalculationRecordResult = Omit<IEEE485Result, StoredOptionalField> &
  Partial<Pick<IEEE485Result, StoredOptionalField>>;

/** #1987: printed in place of a figure the stored sizing record does not carry. */
export const NOT_RECORDED = 'Not recorded';

export interface IEEE485ComplianceCertProps {
  metadata: SharedReportMetadata;
  batterySpecs: IEEE485PDFReportProps['batterySpecs'];
  calculations: IEEE485PDFReportProps['calculations'];
  ieee485Result: IEEE485Result;
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/* ─── Helpers (exported for testing) ─── */

/**
 * EBATT-424 §0/§9 — the single artifact name, reused by every surface that
 * titles it. Sprint 2 moved the literal into `@/lib/reports/calculation-record-naming`
 * (React-free, so server-side surfaces can share it) and re-exports it here so
 * Sprint 1's import path keeps working.
 */
export { CALCULATION_RECORD_TITLE };

/**
 * Describes what the calculation produced. NOT a determination against the
 * standard: two states, neither of which grades the system (EBATT-424 §3.2).
 */
export type CalculationState = 'NO ADVISORIES RAISED' | 'ADVISORIES RAISED';

/** Report whether the run raised advisories. Never a pass/fail verdict. */
export function getCalculationState(warnings: string[]): CalculationState {
  return warnings.length === 0 ? 'NO ADVISORIES RAISED' : 'ADVISORIES RAISED';
}

/**
 * The system-parameters row label for `calculations.temperatureFactors.Kt`.
 *
 * EBATT-496: that field is the TEMPERATURE CORRECTION factor (§6.3.2 + Table 1,
 * docs/references/IEEE485-SOURCES.md:60), so the label this returns names the
 * temperature correction and cites §6.3.2. It previously read "Capacity Rating
 * Factor Kt (§6.4.3)", which attached both the symbol `Kt` and the §6.4.3
 * citation to the wrong quantity: the capacity rating factor is
 * `result.worstCaseKt`, printed separately by `buildSizingResultsRows` as
 * "Kt (h) of the largest term", and the duty-cycle worksheet's `Kt` column. The function and
 * constant NAMES are retained deliberately to keep the blast radius at one string.
 *
 * EBATT-790: the Kt DATA source is named per tier by the separate "Kt Basis"
 * assumptions row (`ktBasisRowValue`), not by this label; the annex table Sprint 1
 * cited exists for no chemistry (IEEE485-SOURCES.md:39-57). This takes NO
 * argument by design: a parameter would invite the retracted A4 conditional back.
 */
export function getKtBasisLabel(): string {
  return IEEE485_KT_BASIS_LABEL;
}

/** Build the system parameters table rows. */
export function buildSystemParamsRows(
  specs: IEEE485ComplianceCertProps['batterySpecs'],
  calcs: IEEE485ComplianceCertProps['calculations'],
  result: IEEE485Result,
): ReportTableRow[] {
  // EBATT-763 Sprint 2 (#924): lithium and NiCd rows cite no IEEE 485 clause.
  const scoped = reportCarriesIeee485Attribution(specs.type, result.sizingProvenance);
  // EBATT-993 Sprint 2: a live NiCd result gates on its own 1115 method note, so
  // a stored pre-964 result keeps the generic record. The efficiency value is not
  // read by the NiCd method, so it carries the reference-only tag there too.
  const isNicad =
    specs.type.trim().toLowerCase() === 'nicad' && nicadResultCarriesMethod(result);
  return [
    { parameter: 'System Voltage', value: `${specs.voltage} V` },
    { parameter: 'Battery Type', value: specs.typeName },
    { parameter: TEMPERATURE_INPUT_LABEL, value: `${specs.temperature} °C` },
    { parameter: 'Backup Duration', value: `${result.totalDurationHours} hours` },
    // EBATT-485 (#717): one precision for this number everywhere. `.toFixed(1)`
    // printed '15.0%' for the common 1.15 margin; `marginFactorToPercent` prints
    // '15' and still keeps a user-typed 12.5 at '12.5'.
    {
      parameter: scoped ? 'Design Margin (IEEE 485-2020 §6.3.3)' : 'Design Margin',
      value: `${marginFactorToPercent(result.designMargin)}%`,
    },
    {
      parameter: scoped ? `Aging Factor (IEEE 485-2020 ${IEEE485_AGING_CLAUSE})` : 'Aging Factor',
      value: result.agingFactor.toFixed(2),
    },
    {
      parameter: scoped ? getKtBasisLabel() : 'Temperature Correction Factor',
      value: calcs.temperatureFactors.Kt.toFixed(4),
    },
    {
      parameter: scoped || isNicad ? `Effective Efficiency (${REFERENCE_ONLY_TAG})` : 'Effective Efficiency',
      value: `${(result.effectiveEfficiency * 100).toFixed(1)}%`,
    },
  ];
}

/** #1987: a figure the record actually carries (absent or non-finite → false). */
function isRecorded(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value);
}

/** EBATT-788 (OD-2): the largest term's Kt (h) and its period; #1987: a missing input prints NOT_RECORDED, never the fraction. */
function worstCaseKtCell(source: CalculationRecordResult): string {
  const w = worstCaseKtHours(source);
  if (w.kind === 'not-recorded') return NOT_RECORDED;
  // worstCaseKtPeriod 0: no section governs, so there is no term and no time.
  if (w.kind === 'no-section') return IEEE485_OUT_OF_SECTION_CELL;
  return `${w.hours.toFixed(KT_HOURS_DECIMALS)} (period ${w.period})`;
}

/**
 * Build the sizing results table rows.
 *
 * EBATT-485 (#717): takes `specs` FIRST — matching `buildSystemParamsRows`' and
 * `buildAssumptionsRows`' existing `(specs, …)` order — because the Energy
 * Capacity row must derive kWh from the CEILED amp-hour figure this same table
 * prints, exactly as the paid PDF does (IEEE485PDFReport.tsx:284). `IEEE485Result`
 * carries no voltage field, so the derivation is impossible from `result` alone.
 */
export function buildSizingResultsRows(
  specs: IEEE485ComplianceCertProps['batterySpecs'],
  result: CalculationRecordResult,
): ReportTableRow[] {
  const { avgCurrent, peakToAverageRatio } = result;
  return [
    { parameter: 'Required Cell Capacity', value: `${result.requiredCellCapacity.toFixed(1)} Ah` },
    { parameter: 'Cells in Series', value: result.cellsInSeries },
    { parameter: 'String Capacity', value: `${result.stringCapacity.toFixed(1)} Ah` },
    // EBATT-485 (#717): identical arithmetic to IEEE485PDFReport.tsx:284, the
    // document this row must agree with. `result.energyCapacity` was the engine's
    // PRE-ceiling value, so printing it made this table contradict its own String
    // Capacity row (ceiled Ah × V ÷ 1000 ≠ energyCapacity) and disagree with the
    // paid PDF for the same job. Since #709 the engine field also derives from the
    // ceiled Ah; this row still derives from the specs, as the PDF does.
    {
      parameter: 'Energy Capacity',
      value: `${((specs.capacity * specs.voltage) / 1000).toFixed(1)} kWh`,
    },
    // EBATT-437 / ADR-015 D3: names the period. Row arity stays 7 (consumers index rows[4]…).
    // EBATT-788: Kt (h), the factor ΔI is multiplied by; the stored fraction is never printed here.
    { parameter: LARGEST_TERM_KT_HOURS_LABEL, value: worstCaseKtCell(result) },
    {
      parameter: 'Peak-to-Average Current Ratio',
      value: isRecorded(peakToAverageRatio) ? peakToAverageRatio.toFixed(2) : NOT_RECORDED,
    },
    {
      parameter: 'Charger Current Rating (Load + C/10)',
      value: isRecorded(avgCurrent)
        ? `${(avgCurrent + 0.1 * result.requiredCellCapacity).toFixed(1)} A`
        : NOT_RECORDED,
    },
  ];
}

/**
 * Build the assumptions table rows (EBATT-424 §3.6 / PRD §10.1.4).
 *
 * Every field is a RESTATEMENT of a value the engine already produced — this
 * builder computes nothing. A published preliminary calculation has to carry the
 * basis it rests on, or a reader cannot tell what it assumed.
 *
 * EBATT-456 Sprint 4 (FB-1): the sizing-provenance disclosure is NOT a row
 * here. It was, briefly (Sprint 3) — a conditional 7th row whose value was the
 * full `SIZING_PROVENANCE_COPY` sentence. Tester-measured (render-and-read-back,
 * not estimated): that sentence wraps to 7 lines inside the table's narrow
 * `flex:1` value column, ~82pt tall against 24pt neighbours, and forces the
 * atomic "Assumptions and Basis" section to push the whole document to a 3rd
 * page for all four `SizingProvenance` arms. The component below renders it as
 * its own block AFTER this table instead — same non-tabular pattern as the
 * Method section's notes/warnings blocks, at full section width.
 */
export function buildAssumptionsRows(
  specs: IEEE485ComplianceCertProps['batterySpecs'],
  calcs: IEEE485ComplianceCertProps['calculations'],
  result: IEEE485Result,
): ReportTableRow[] {
  // EBATT-763 Sprint 2 (#924): same six rows, in the same order; lithium and
  // NiCd rows name no IEEE 485 clause and no in-repo Kt data source.
  const scoped = reportCarriesIeee485Attribution(specs.type, result.sizingProvenance);
  // EBATT-993 Sprint 2: a NiCd result with the EBATT-964 method note names the
  // 1115 bases it actually used. Gated on the method note so a stored pre-964
  // result keeps the generic row below.
  const isNicad =
    specs.type.trim().toLowerCase() === 'nicad' && nicadResultCarriesMethod(result);
  if (isNicad) {
    return [
      { parameter: 'Calculation Engine Version', value: nicadEngineVersionLabel() },
      { parameter: 'Kt Basis', value: nicadKtBasisShort(result) },
      {
        parameter: 'Temperature Basis',
        value:
          `${specs.temperature} °C design temperature; ${nicadRatingBasisValue(result)} rating basis; ` +
          `manufacturer derating by plate type and discharge time (IEEE Std 1115-2025 6.3.2)`,
      },
      { parameter: 'Design Margin Factor (IEEE Std 1115-2025 6.3.3.2)', value: result.designMargin.toFixed(2) },
      { parameter: 'Aging Factor (IEEE Std 1115-2025 6.3.3.4)', value: result.agingFactor.toFixed(2) },
      { parameter: 'Temperature Correction Factor (effective Tt ratio)', value: calcs.temperatureFactors.Kt.toFixed(4) },
    ];
  }
  if (!scoped) {
    return [
      { parameter: 'Calculation Engine Version', value: engineVersionLabel(false) },
      { parameter: 'Kt Basis', value: GENERIC_ESTIMATE_LABEL },
      { parameter: 'Temperature Basis', value: `${specs.temperature} °C, lowest expected electrolyte; lead-acid correction table` },
      { parameter: 'Design Margin Factor', value: result.designMargin.toFixed(2) },
      { parameter: 'Aging Factor', value: result.agingFactor.toFixed(2) },
      { parameter: 'Temperature Correction Factor', value: calcs.temperatureFactors.Kt.toFixed(4) },
    ];
  }
  // EBATT-790: name the tier the sizing used; an absent provenance prints "Not recorded".
  const ktBasis = result.sizingProvenance === 'out-of-scope-chemistry' ? undefined : result.sizingProvenance;
  return [
    { parameter: 'Calculation Engine Version', value: IEEE485_ENGINE_VERSION },
    { parameter: 'Kt Basis', value: ktBasisRowValue(ktBasis) },
    { parameter: 'Temperature Basis', value: `${specs.temperature} °C, lowest expected electrolyte; correction per §6.3.2 (25 °C reference)` },
    { parameter: 'Design Margin Factor (§6.3.3)', value: result.designMargin.toFixed(2) },
    { parameter: `Aging Factor (${IEEE485_AGING_CLAUSE})`, value: result.agingFactor.toFixed(2) },
    // EBATT-496: this row prints `temperatureFactors.Kt`, which is the
    // TEMPERATURE CORRECTION factor (§6.3.2), not the capacity rating factor.
    // The old label cited §6.4.3 and claimed the symbol `Kt`, both of which
    // belong to `result.worstCaseKt` — reported separately as "Kt (h) of the largest term".
    { parameter: 'Temperature Correction Factor (§6.3.2)', value: calcs.temperatureFactors.Kt.toFixed(4) },
  ];
}

/* ─── Calculation-record-specific styles ─── */

const certStyles = StyleSheet.create({
  recordTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 4,
  },
  recordState: {
    fontSize: 10,
    color: REPORT_COLORS.body,
    marginBottom: 12,
  },
  noticeHeading: {
    fontSize: 11,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 4,
  },
  noticeBody: {
    fontSize: 9,
    color: REPORT_COLORS.body,
    lineHeight: 1.4,
  },
  methodItem: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  methodBullet: {
    fontSize: 10,
    color: REPORT_COLORS.muted,
    marginRight: 6,
    width: 14,
  },
  methodText: {
    fontSize: 9,
    color: REPORT_COLORS.body,
    flex: 1,
    lineHeight: 1.4,
  },
  noteItem: {
    flexDirection: 'row',
    marginBottom: 3,
  },
  noteBullet: {
    fontSize: 9,
    color: REPORT_COLORS.muted,
    marginRight: 6,
    width: 10,
  },
  noteText: {
    fontSize: 9,
    color: REPORT_COLORS.muted,
    flex: 1,
    lineHeight: 1.4,
  },
  warningText: {
    fontSize: 9,
    color: REPORT_COLORS.warning,
    flex: 1,
    lineHeight: 1.4,
  },
  provenanceHeading: {
    fontSize: 9,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 3,
  },
  provenanceText: {
    fontSize: 9,
    color: REPORT_COLORS.body,
    lineHeight: 1.4,
  },
});

/* ─── Table column definitions ─── */

const PARAM_COLUMNS: ReportTableColumn[] = [
  { key: 'parameter', header: 'Parameter', flex: 2 },
  { key: 'value', header: 'Value', flex: 1, align: 'right' },
];

/* ─── What the calculation ran (statements of method, not of conformance) ─── */

/**
 * EBATT-429: exported so a test can derive what the Method section must contain
 * from the same source the document renders, instead of hand-copying the four
 * strings. A hand-written copy cannot notice a dropped bullet — it agrees with
 * itself while the page is empty.
 */
export const METHOD_ITEMS = [
  'Load profile analyzed by the §6 duty-cycle method',
  'Temperature correction applied per §6.3.2',
  `Aging factor applied for end-of-life capacity per ${IEEE485_AGING_CLAUSE}`,
  'Capacity rating factor (Kt) applied per §6.4.3',
];

/**
 * EBATT-763 Sprint 2: the Method items for the record's chemistry scope.
 * EBATT-993 Sprint 2: a NiCd result gets the IEEE Std 1115-2025 method items; the
 * default keeps every existing caller and test unchanged.
 */
export function methodItemsFor(scoped: boolean, isNicad = false): readonly string[] {
  return scoped ? METHOD_ITEMS : isNicad ? NICAD_METHOD_ITEMS : GENERIC_METHOD_ITEMS;
}

/**
 * The fifth Method bullet: dynamic, computed from the result rather than fixed.
 *
 * EBATT-429: extracted from the component body and exported for the same reason
 * as METHOD_ITEMS. It is a render source the section has always had, and an
 * oracle built only from `METHOD_ITEMS + complianceNotes + warnings` cannot fail
 * when THIS bullet is dropped. One definition, called by both the component and
 * the test.
 */
export function formatDesignMarginNote(result: IEEE485Result, scoped = true): string {
  // EBATT-485 (#717): same helper, same precision as the System Parameters row
  // above and as the paid PDF's K_dm sentence. EBATT-763: no clause when
  // `scoped` is false; the default keeps every one-argument caller unchanged.
  const designMarginPct = marginFactorToPercent(result.designMargin);
  return `Design margin ${designMarginPct}% applied${scoped ? ' per §6.3.3' : ''}`;
}

/* ─── Document ─── */

const DISCLAIMER =
  'This calculation record is generated by automated calculation software. Results should be verified by a qualified engineer before use in design or procurement decisions.';

const IEEE485ComplianceCert: React.FC<IEEE485ComplianceCertProps> = ({
  metadata,
  batterySpecs,
  calculations,
  ieee485Result,
  pro = false,
}) => {
  const calculationState = getCalculationState(ieee485Result.warnings);
  // EBATT-763 Sprint 2 (#924): lithium and NiCd records carry no IEEE 485 title,
  // badge, Method clause or margin clause.
  const scoped = reportCarriesIeee485Attribution(batterySpecs.type, ieee485Result.sizingProvenance);
  // EBATT-993 Sprint 2: the NiCd title and method apply only to a live result
  // that carries the EBATT-964 method note, never on the chemistry string alone.
  const isNicad =
    batterySpecs.type.trim().toLowerCase() === 'nicad' &&
    nicadResultCarriesMethod(ieee485Result);
  // EBATT-913 Sprint 2 (operator amendment B3): the switch is the block's
  // presence, never the chemistry string. A stored pre-L2 lithium result has no
  // block and keeps the generic record, exactly as it rendered before this spec.
  const lfp =
    'lithiumSizing' in ieee485Result ? (ieee485Result.lithiumSizing ?? null) : null;
  const designMarginNote = formatDesignMarginNote(ieee485Result, scoped);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader
          metadata={
            lfp
              ? { ...metadata, title: lithiumRecordTitle(lfp.provisional) }
              : isNicad
                ? { ...metadata, title: nicadRecordTitle() }
                : scoped
                  ? metadata
                  : { ...metadata, title: GENERIC_ESTIMATE_RECORD_TITLE }
          }
          badgeLabel={scoped && !lfp ? undefined : 'Calculation Record'}
        />

        {lfp ? (
          <>
            <Text style={certStyles.recordState}>Calculation state: {calculationState}</Text>
            <IEEE485LithiumReportSection lithium={lfp} />
          </>
        ) : (
          <>
        {/* Accuracy notice — the same shared constant the calculator page and the
            paid PDF render, placed above the figures deliberately: this is the
            document's most consequential statement (EBATT-424 §3.7, #720). */}
        <View style={reportStyles.warningBox}>
          <Text style={certStyles.noticeHeading}>{IEEE485_ACCURACY_NOTICE.heading}</Text>
          <Text style={certStyles.noticeBody}>{IEEE485_ACCURACY_NOTICE.body}</Text>
        </View>

        {/* Record identification. No verdict badge and no performative sentence:
            this document reports what was computed (EBATT-424 §3.1, §3.2). */}
        <View style={reportStyles.section}>
          <Text style={certStyles.recordTitle}>
            {isNicad ? nicadRecordTitle() : scoped ? CALCULATION_RECORD_TITLE : GENERIC_ESTIMATE_RECORD_TITLE}
          </Text>
          <Text style={certStyles.recordState}>Calculation state: {calculationState}</Text>
        </View>

        {/* System Parameters. EBATT-429: `buildSystemParamsRows` is an 8-row
            literal, so the section always fits on a page and atomic is safe. */}
        <ReportSection title="System Parameters" wrap={false}>
          <ReportTable
            columns={PARAM_COLUMNS}
            rows={buildSystemParamsRows(batterySpecs, calculations, ieee485Result)}
          />
        </ReportSection>

        {/* Sizing Results. EBATT-429: THE user-visible defect — at real page
            positions this table was dropped entirely from the paid PDF while the
            heading still rendered, so the calculator's core output was missing
            and nothing signalled it. `buildSizingResultsRows` is a 7-row
            literal; atomic is safe and is the fix. */}
        <ReportSection title="Sizing Results" wrap={false}>
          <ReportTable
            columns={PARAM_COLUMNS}
            rows={buildSizingResultsRows(batterySpecs, ieee485Result)}
          />
        </ReportSection>

        {/* Assumptions and Basis. EBATT-429: `buildAssumptionsRows` is a 6-row
            literal; atomic is safe. */}
        <ReportSection title="Assumptions and Basis" wrap={false}>
          <ReportTable
            columns={PARAM_COLUMNS}
            rows={buildAssumptionsRows(batterySpecs, calculations, ieee485Result)}
          />

          {/* EBATT-456 Sprint 4 (FB-1): the sizing-provenance disclosure, as its
              own block below the table — not a table row. Conditional because
              `sizingProvenance` is optional (types.ts:184); an absent field
              renders nothing, i.e. the pre-EBATT-456 section exactly. Do NOT
              edit `SIZING_PROVENANCE_COPY`/`SIZING_PROVENANCE_HEADING` here —
              Sprint 4 also plans a byte-exact parity guard against that map. */}
          {ieee485Result.sizingProvenance && (
            <View style={{ marginTop: 8 }}>
              <Text style={certStyles.provenanceHeading}>{SIZING_PROVENANCE_HEADING}</Text>
              <Text style={certStyles.provenanceText}>
                {SIZING_PROVENANCE_COPY[ieee485Result.sizingProvenance]}
              </Text>
            </View>
          )}
        </ReportSection>

        {/* EBATT-724 FB-P (R-S3-1): the capacity-rating-basis sentences, as a
            SIBLING of the atomic "Assumptions and Basis" section — not inside it,
            so a later growth of that `wrap={false}` section cannot clamp these
            lines off the sheet (@react-pdf draws an over-tall atomic section's
            overflow off-page while the text still extracts). On the test fixture
            both placements measured the same: 3 pages with a basis, 2 without,
            the extra page being the wrappable Method section's last advisory.
            Renders nothing for a result stored before the field existed. */}
        <IEEE485RatingBasisPdf result={ieee485Result} />

        {/* EBATT-787: ADR-019 (b.2) charge voltages, a SIBLING of the atomic
            section for the R-S3-1 reason above. Renders nothing without the field. */}
        <IEEE485ChargeCompensationPdf result={ieee485Result} />

        {/* Method. EBATT-429 — `wrap` is EXPLICITLY true here, and that is not an
            oversight to tidy away. Unlike the three tables above, this section is
            data-driven: `complianceNotes` and `warnings` are engine-emitted and
            unbounded, so it can exceed one page. @react-pdf clamps a
            `wrap={false}` section to a single page and draws the overflow off the
            sheet, which would trade the drop bug for TRUNCATED ADVISORIES on a
            paid document.

            Sprint 2 derived `MAX_ATOMIC_SECTION_ROWS` and deliberately did NOT
            apply it here, because it is measured in `<ReportTable>` rows — one
            rendered line each — and this section's items are prose bullets that
            wrap to several lines. Measured by
            src/__tests__/reports/report-section-threshold.test.ts: 25 bullets of
            >=120 characters need TWO pages, while the same 25 rendered atomically
            clamp to one. So the row-count rule OVERSTATES what fits here, and
            `sectionWrap(itemCount)` would be actively unsafe on this section.
            Sprint 3 converts Method on a prose-aware measure; until then `true`
            is byte-identical to pre-EBATT-429 behaviour and is the safe side of
            the trade. */}
        <ReportSection title="Method" wrap={true}>
          {methodItemsFor(scoped, isNicad).map((item, idx) => (
            <View key={idx} style={certStyles.methodItem}>
              <Text style={certStyles.methodBullet}>•</Text>
              <Text style={certStyles.methodText}>{item}</Text>
            </View>
          ))}
          {/* Dynamic design margin note with actual value */}
          <View style={certStyles.methodItem}>
            <Text style={certStyles.methodBullet}>•</Text>
            <Text style={certStyles.methodText}>{designMarginNote}</Text>
          </View>

          {/* Engine-emitted notes. Rendered generically over the whole array —
              EBATT-419's surface guard pins exactly one `.map(` and no indexing. */}
          {ieee485Result.complianceNotes.length > 0 && (
            <View style={{ marginTop: 6 }}>
              {ieee485Result.complianceNotes.map((note, idx) => (
                <View key={`note-${idx}`} style={certStyles.noteItem}>
                  <Text style={certStyles.noteBullet}>•</Text>
                  <Text style={certStyles.noteText}>{note}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Warnings */}
          {ieee485Result.warnings.length > 0 && (
            <View style={{ marginTop: 6 }}>
              <Text style={{ fontSize: 9, fontWeight: 'bold', color: REPORT_COLORS.warning, marginBottom: 3 }}>
                Advisories:
              </Text>
              {ieee485Result.warnings.map((warning, idx) => (
                <View key={`warn-${idx}`} style={certStyles.noteItem}>
                  <Text style={certStyles.noteBullet}>!</Text>
                  <Text style={certStyles.warningText}>{warning}</Text>
                </View>
              ))}
            </View>
          )}
        </ReportSection>
          </>
        )}

        <ReportFooter disclaimer={DISCLAIMER} reportId={metadata.reportId} />
      </Page>
    </Document>
  );
};

export default IEEE485ComplianceCert;
