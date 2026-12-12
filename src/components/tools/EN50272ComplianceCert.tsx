/**
 * EN 50272-2:2001 Ventilation Calculation Certificate — single-page formal PDF.
 * Reports the hydrogen venting calculation and links the published verification record.
 * Uses shared Sprint 1 building blocks (ReportHeader/Footer/Section/Table).
 *
 * EBATT-043 Sprint 3, Phase 2.
 */
import React from 'react';
import { Document, Page, View, Text, StyleSheet, Link } from '@react-pdf/renderer';
import {
  ReportHeader,
  ReportFooter,
  ReportSection,
  ReportTable,
  sectionWrap,
} from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import type { SharedReportMetadata, ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
import type { HydrogenVentingPDFReportProps } from '@/generated/types';
import { HYDROGEN_PRODUCTION_NOTE, APERTURE_FLOOR_NOTE, STACK_EFFECT_NOTE, VERIFICATION_CLAIM, VERIFICATION_HREF, capacityBasisPlain, NEUTRAL_HYDROGEN_CONCENTRATION_ROW, NEUTRAL_VENTILATION_TYPE_ROW } from '@/lib/calculations/shared/h2-venting-copy';

/* ─── Props ─── */
export interface EN50272ComplianceCertProps {
  metadata: SharedReportMetadata;
  batteryParams: HydrogenVentingPDFReportProps['batteryParams'];
  roomParams: HydrogenVentingPDFReportProps['roomParams'];
  results: HydrogenVentingPDFReportProps['results'];
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/* ─── Helpers (exported for testing) ─── */

export type ComplianceStatus = typeof VERIFICATION_CLAIM | 'REVIEW REQUIRED';

/** Determine compliance status from results.isCompliant boolean. */
export function getComplianceStatus(isCompliant: boolean): ComplianceStatus {
  return isCompliant ? VERIFICATION_CLAIM : 'REVIEW REQUIRED';
}

/** Map compliance status to color. */
export function getStatusColor(status: ComplianceStatus): string {
  return status === VERIFICATION_CLAIM ? REPORT_COLORS.success : REPORT_COLORS.danger;
}

/** Build the battery installation parameters table rows. */
export function buildBatteryParamsRows(
  params: EN50272ComplianceCertProps['batteryParams'],
): ReportTableRow[] {
  return [
    { parameter: 'Battery Type', value: params.batteryType },
    { parameter: 'Charging Method', value: params.chargingMethod },
    { parameter: 'Number of Cells', value: params.numCells },
    { parameter: `Capacity ${capacityBasisPlain(params.batteryType)}`, value: `${params.capacity} Ah` },
    { parameter: 'Gas Evolution Current', value: `${params.gasEvolutionCurrent} A` },
  ];
}

/** Build the room & ventilation parameters table rows. */
export function buildRoomParamsRows(
  params: EN50272ComplianceCertProps['roomParams'],
): ReportTableRow[] {
  const rows: ReportTableRow[] = [
    { parameter: 'Room Dimensions', value: `${params.length} × ${params.width} × ${params.height} m` },
    { parameter: 'Room Volume', value: `${params.roomVolume} m³` },
    { parameter: 'Ventilation Type', value: params.ventilationType },
  ];
  if (params.ventilationType === 'Natural' || params.ventilationType === 'Hybrid') {
    rows.push({ parameter: 'Height Difference', value: `${params.heightDifference} m` });
  }
  rows.push(
    { parameter: 'Ambient Temperature', value: `${params.ambientTemp} °C` },
    { parameter: 'Altitude', value: `${params.altitude} m` },
  );
  return rows;
}

/** Build the ventilation results table rows. */
export function buildVentilationResultsRows(
  results: EN50272ComplianceCertProps['results'],
): ReportTableRow[] {
  const rows: ReportTableRow[] = [
    { parameter: `Hydrogen Production Rate — ${HYDROGEN_PRODUCTION_NOTE}`, value: `${results.hydrogenProduction} m³/h` },
    { parameter: 'Natural Ventilation Flow', value: `${results.naturalVentFlow} m³/h` },
  ];
  if (results.forcedVentFlow !== '0.000') {
    rows.push({ parameter: 'Forced Ventilation Flow', value: `${results.forcedVentFlow} m³/h` });
  }
  rows.push(
    {
      parameter: 'Required Aperture Area',
      value: `${results.apertureArea} cm²${results.stackEffectApplied && results.standardApertureArea ? ` (${STACK_EFFECT_NOTE}; A = 28·Q with eBatt's 100 cm² floor: ${results.standardApertureArea} cm²)` : ''}`,
    },
    { parameter: 'Equivalent Opening Diameter', value: `${results.requiredDiameter} cm` },
    { parameter: 'Safety Margin (vs eBatt floor)', value: `${results.safetyMargin}%` },
  );
  return rows;
}

/* ─── Certificate-specific styles ─── */

const certStyles = StyleSheet.create({
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 4,
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  statusText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#ffffff',
  },
  statementText: {
    fontSize: 10,
    lineHeight: 1.6,
    color: REPORT_COLORS.body,
    marginBottom: 12,
  },
  checkItem: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  checkMark: {
    fontSize: 10,
    color: REPORT_COLORS.success,
    marginRight: 6,
    width: 14,
  },
  checkText: {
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
});

/* ─── Table column definitions ─── */

const PARAM_COLUMNS: ReportTableColumn[] = [
  { key: 'parameter', header: 'Parameter', flex: 2 },
  { key: 'value', header: 'Value', flex: 1, align: 'right' },
];

/* ─── Constants ─── */

const DISCLAIMER =
  'This certificate is generated by automated calculation software. Results should be verified by a qualified engineer before use in design or procurement decisions.';

/* ─── Document ─── */

const EN50272ComplianceCert: React.FC<EN50272ComplianceCertProps> = ({
  metadata,
  batteryParams,
  roomParams,
  results,
  pro = false,
}) => {
  const status = getComplianceStatus(results.isCompliant);
  const statusColor = getStatusColor(status);

  // EBATT-429 Sprint 3. Hoisted so the same array supplies both the rows and
  // the count handed to `sectionWrap`. All three are hard-bounded at 5-6 rows.
  const batteryParamsRows = buildBatteryParamsRows(batteryParams);
  const roomParamsRows = buildRoomParamsRows(roomParams);
  const ventilationResultsRows = buildVentilationResultsRows(results);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />

        {/* Compliance Statement */}
        <View style={reportStyles.section}>
          <View style={[certStyles.statusBadge, { backgroundColor: statusColor }]}>
            <Link src={VERIFICATION_HREF} style={certStyles.statusText}>{status}</Link>
          </View>
          <Text style={certStyles.statementText}>
            The figures in this certificate are calculated per EN 50272-2:2001, except eBatt's own 100 cm² floor and stack-effect method, which it labels where they apply. The
            <Link src={VERIFICATION_HREF}> verification record</Link> publishes the clause map and the ten worked cases.
          </Text>
        </View>

        {/* Battery Installation Parameters */}
        <ReportSection
          title="Battery Installation Parameters"
          wrap={sectionWrap(batteryParamsRows.length)}
        >
          <ReportTable columns={PARAM_COLUMNS} rows={batteryParamsRows} />
        </ReportSection>

        {/* Room & Ventilation Parameters */}
        <ReportSection
          title="Room &amp; Ventilation Parameters"
          wrap={sectionWrap(roomParamsRows.length)}
        >
          <ReportTable columns={PARAM_COLUMNS} rows={roomParamsRows} />
        </ReportSection>

        {/* Ventilation Results */}
        <ReportSection
          title="Ventilation Results"
          wrap={sectionWrap(ventilationResultsRows.length)}
        >
          <ReportTable columns={PARAM_COLUMNS} rows={ventilationResultsRows} />
        </ReportSection>

        {/*
          EBATT-429 Sprint 3 DELIBERATELY leaves this section at the `wrap`
          default — NOT an oversight. `MAX_ATOMIC_SECTION_ROWS` is derived in
          units of one-line `<ReportTable>` rows; this section is PROSE (five
          wrapping `checkText` blocks plus an UNBOUNDED
          `results.recommendations.map`). Sprint 2's prose case measured that 25
          bullets of that shape already need two pages, so `sectionWrap(5 + n)`
          would return `false` and clamp a section that may legitimately need
          two — trading the drop bug for unconditional truncation of the
          recommendations on a paid certificate. Sprint 4 converts it on a
          prose-aware threshold, with `IEEE485ComplianceCert`'s Method (:295-310).
        */}
        <ReportSection title="EN 50272-2 Compliance Checklist">
          <View style={certStyles.checkItem}>
            <Text style={certStyles.checkMark}>✓</Text>
            <Text style={certStyles.checkText}>
              Hydrogen production rate calculated per EN 50272-2 formula QH2 = 0.42e-3 × n × Igas × {capacityBasisPlain(batteryParams.batteryType)} / 1000
            </Text>
          </View>
          <View style={certStyles.checkItem}>
            <Text style={certStyles.checkMark}>✓</Text>
            <Text style={certStyles.checkText}>
              Required ventilation flow calculated per EN 50272-2 methodology
            </Text>
          </View>
          <View style={certStyles.checkItem}>
            <Text style={certStyles.noteBullet}>—</Text>
            <Text style={certStyles.checkText}>
              {`Aperture area: A = max(28·Q, eBatt's 100 cm² floor). ${APERTURE_FLOOR_NOTE}`}
            </Text>
          </View>
          <View style={certStyles.checkItem}>
            <Text style={certStyles.noteBullet}>—</Text>
            <Text style={certStyles.checkText}>
              {NEUTRAL_HYDROGEN_CONCENTRATION_ROW}
            </Text>
          </View>
          <View style={certStyles.checkItem}>
            <Text style={certStyles.noteBullet}>—</Text>
            <Text style={certStyles.checkText}>
              {NEUTRAL_VENTILATION_TYPE_ROW}
            </Text>
          </View>
          {/* Recommendations */}
          {results.recommendations.length > 0 && (
            <View style={{ marginTop: 6 }}>
              {results.recommendations.map((rec, idx) => (
                <View key={`rec-${idx}`} style={certStyles.noteItem}>
                  <Text style={certStyles.noteBullet}>•</Text>
                  <Text style={certStyles.noteText}>{rec}</Text>
                </View>
              ))}
            </View>
          )}
        </ReportSection>
        <ReportFooter disclaimer={DISCLAIMER} reportId={metadata.reportId} />
      </Page>
    </Document>
  );
};
export default EN50272ComplianceCert;
