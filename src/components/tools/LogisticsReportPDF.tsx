/**
 * Logistics Assessment Report — @react-pdf Document component.
 * Generates a downloadable PDF covering hazmat classification, containerization,
 * and optionally landed cost breakdown.
 * Uses shared building blocks from src/lib/reports/ (EBATT-043-S1P1).
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import {
  ReportHeader,
  ReportFooter,
  ReportTable,
  ReportSection,
  sectionWrapLandscape,
} from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import type { ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
import type { LogisticsReportProps } from '@/lib/reports/logistics-report-props';
import type { BatteryDimensions, HazmatClassification } from '@/lib/logistics/types';
import { buildLandedCostRows } from '@/lib/reports/logistics-cost-rows';
export { buildLandedCostRows } from '@/lib/reports/logistics-cost-rows';
import { formatDutyRate, formatVatRate } from '@/lib/logistics/hs-codes';

/* ─── Exported helpers (tested) ─── */

/** Printed where the stored step carries no source for a Shipment Summary field. */
const MISSING_VALUE = '—';

export function formatDimensions(dims: BatteryDimensions): string {
  return `${dims.lengthMm} × ${dims.widthMm} × ${dims.heightMm} mm`;
}

export function formatUtilization(volumePercent: number, weightPercent: number): string {
  return `Vol: ${volumePercent.toFixed(1)}% | Wt: ${weightPercent.toFixed(1)}%`;
}

export function buildHazmatRows(hazmat: HazmatClassification): ReportTableRow[] {
  const rows: ReportTableRow[] = [
    { field: 'UN Number', value: hazmat.unNumber },
    { field: 'Proper Shipping Name', value: hazmat.properShippingName },
    { field: 'Hazard Class', value: `Class ${hazmat.hazardClass}` },
  ];
  if (hazmat.packingGroup) {
    rows.push({ field: 'Packing Group', value: `PG ${hazmat.packingGroup}` });
  }
  if (hazmat.requiredLabels.length > 0) {
    rows.push({ field: 'Required Labels', value: hazmat.requiredLabels.join(', ') });
  }
  if (hazmat.requiredDocuments.length > 0) {
    rows.push({ field: 'Required Documents', value: hazmat.requiredDocuments.join(', ') });
  }
  if (hazmat.specialProvisions.length > 0) {
    rows.push({ field: 'Special Provisions', value: hazmat.specialProvisions.join(', ') });
  }
  return rows;
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Appends the EBATT-663 estimate label to a formatted value (A4: defined values only). */
function estimatedLabel(value: string, estimated: boolean | undefined): string {
  return estimated === true ? `${value} (estimated)` : value;
}

/* ─── Column definitions ─── */

const HAZMAT_COLUMNS: ReportTableColumn[] = [
  { key: 'field', header: 'Field', flex: 1.5 },
  { key: 'value', header: 'Value', flex: 3 },
];

const CONTAINER_COLUMNS: ReportTableColumn[] = [
  { key: 'field', header: 'Parameter', flex: 1.5 },
  { key: 'value', header: 'Value', flex: 1, align: 'right' },
];

const LANDED_COST_COLUMNS: ReportTableColumn[] = [
  { key: 'component', header: 'Component', flex: 2 },
  { key: 'amount', header: 'Amount (USD)', flex: 1, align: 'right' },
  { key: 'description', header: 'Description', flex: 2.5 },
];

/* ─── Row builders ─── */

export function buildContainerRows(
  c: LogisticsReportProps['result']['containerization'],
): ReportTableRow[] {
  return [
    { field: 'Container Type', value: c.containerType },
    { field: 'Batteries per Pallet', value: c.batteriesPerPallet },
    { field: 'Stacking Levels', value: c.stackingLevels },
    { field: 'Pallets per Container', value: c.palletsPerContainer },
    { field: 'Pallets Required', value: c.palletsRequired },
    { field: 'Containers Required', value: c.containersRequired },
    { field: 'Total Batteries Loaded', value: c.totalBatteriesLoaded },
    { field: 'Wasted Capacity', value: `${c.wastedCapacity} batteries` },
    { field: 'Utilization', value: formatUtilization(c.volumeUtilizationPercent, c.weightUtilizationPercent) },
  ];
}

/* ─── Section-height estimates (EBATT-429 Sprint 4) ─── */

/*
 * This document renders on an A4 LANDSCAPE page (see `<Page>` below), so every
 * `wrap` decision here uses `sectionWrapLandscape` — measured capacity 17
 * one-line rows against portrait's 27. Using the portrait `sectionWrap` would
 * mark an 18-25 row section atomic and let @react-pdf clamp it, silently
 * dropping the overflow off the sheet.
 *
 * The three constants below convert a section's NON-table content into the same
 * unit the threshold is expressed in (one-line table rows). All three
 * deliberately OVER-count: over-counting can only push a section toward
 * `wrap: true` (splitting, which is today's recoverable behaviour), never toward
 * clamping.
 */

/** The two Shipment Summary field rows, each a label + a value line. */
const SHIPMENT_SUMMARY_LINES = 4;

/** The Class-9 warning box above the hazmat table (renders iff hazardClass === '9'). */
const HAZMAT_WARNING_LINES = 2;

/**
 * Everything in Landed Cost that is not a table row: the HS-code/duty/tax field
 * row, the total info box, and the disclaimer.
 *
 * MEASURED, not only read from this source: reproducing this section's exact
 * shape around an n-row table on a landscape page seats 13 data rows where a
 * bare table seats 17, so the chrome genuinely costs 4 row-units. 7 is carried
 * rather than 4 to keep headroom, and because a partial breakdown adds one
 * prose line ("Not estimated: …"). Re-derive with the other report chrome constants in Sprint 6.
 */
const LANDED_COST_CHROME_LINES = 7;

/* ─── Document ─── */

export default function LogisticsReportPDF({
  result,
  inputSummary,
  metadata,
  pro = false,
}: LogisticsReportProps): React.ReactElement {
  const { hazmat, containerization, landedCost } = result;

  // Hoisted so the count a `wrap` decision is made from and the array the table
  // renders are provably the same array.
  const hazmatRows = buildHazmatRows(hazmat);
  const containerRows = buildContainerRows(containerization);
  const landedCostRows = landedCost ? buildLandedCostRows(landedCost) : [];
  const landedCostPartial = landedCost?.estimateComplete === false;
  const landedCostTotal = landedCostPartial
    ? landedCost?.estimatedSubtotalUsd ?? null
    : landedCost?.totalLandedCostUsd ?? landedCost?.estimatedSubtotalUsd ?? null;
  const hazmatLines =
    hazmatRows.length + (hazmat.hazardClass === '9' ? HAZMAT_WARNING_LINES : 0);

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />

        {/* Shipment Summary */}
        <ReportSection
          title="Shipment Summary"
          wrap={sectionWrapLandscape(SHIPMENT_SUMMARY_LINES)}
        >
          <View style={reportStyles.row}>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Chemistry</Text>
              <Text style={reportStyles.value}>{inputSummary.chemistry ?? MISSING_VALUE}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Battery Weight</Text>
              <Text style={reportStyles.value}>
                {inputSummary.batteryWeightKg === undefined
                  ? MISSING_VALUE
                  : estimatedLabel(`${inputSummary.batteryWeightKg} kg`, inputSummary.estimated?.weight)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Quantity</Text>
              <Text style={reportStyles.value}>
                {inputSummary.quantity === undefined
                  ? MISSING_VALUE
                  : estimatedLabel(String(inputSummary.quantity), inputSummary.estimated?.quantity)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Transport Mode</Text>
              <Text style={reportStyles.value}>
                {inputSummary.transportMode
                  ? inputSummary.transportMode.toUpperCase()
                  : MISSING_VALUE}
              </Text>
            </View>
          </View>
          <View style={[reportStyles.row, { marginTop: 8 }]}>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Dimensions</Text>
              <Text style={reportStyles.value}>
                {inputSummary.batteryDimensions
                  ? estimatedLabel(
                      formatDimensions(inputSummary.batteryDimensions),
                      inputSummary.estimated?.dimensions,
                    )
                  : MISSING_VALUE}
              </Text>
            </View>
            {inputSummary.originCountry && (
              <View style={{ flex: 1 }}>
                <Text style={reportStyles.label}>Origin</Text>
                <Text style={reportStyles.value}>{inputSummary.originCountry}</Text>
              </View>
            )}
            {inputSummary.destinationCountry && (
              <View style={{ flex: 1 }}>
                <Text style={reportStyles.label}>Destination</Text>
                <Text style={reportStyles.value}>{inputSummary.destinationCountry}</Text>
              </View>
            )}
          </View>
        </ReportSection>

        {/* Hazmat Classification */}
        <ReportSection
          title="Hazmat Classification"
          wrap={sectionWrapLandscape(hazmatLines)}
        >
          {hazmat.hazardClass === '9' && (
            <View style={reportStyles.warningBox}>
              <Text style={[reportStyles.text, { color: REPORT_COLORS.warning, fontWeight: 'bold' }]}>
                Class 9 — Lithium Battery: Special handling and documentation required per IATA/IMDG.
              </Text>
            </View>
          )}
          <ReportTable columns={HAZMAT_COLUMNS} rows={hazmatRows} />
        </ReportSection>

        {/* Containerization Plan */}
        <ReportSection
          title="Containerization Plan"
          wrap={sectionWrapLandscape(containerRows.length)}
        >
          <ReportTable columns={CONTAINER_COLUMNS} rows={containerRows} />
        </ReportSection>

        {/* Landed Cost Breakdown (conditional) */}
        {landedCost && (
          <ReportSection
            title="Landed Cost Breakdown"
            wrap={sectionWrapLandscape(landedCostRows.length + LANDED_COST_CHROME_LINES)}
          >
            <View style={reportStyles.row}>
              <View style={{ flex: 1 }}>
                <Text style={reportStyles.label}>HS Code</Text>
                <Text style={reportStyles.value}>{landedCost.hsCode}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={reportStyles.label}>Duty Rate</Text>
                <Text style={reportStyles.value}>
                  {formatDutyRate(landedCost.dutyRatePercent, inputSummary.destinationCountry)}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={reportStyles.label}>Tax Rate</Text>
                <Text style={reportStyles.value}>{formatVatRate(landedCost.taxRatePercent, inputSummary.destinationCountry)}</Text>
              </View>
            </View>
            <ReportTable columns={LANDED_COST_COLUMNS} rows={landedCostRows} />
            <View style={reportStyles.infoBox}>
              <View style={reportStyles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={reportStyles.label}>{landedCostPartial ? 'Estimated Subtotal' : 'Total Landed Cost'}</Text>
                  <Text style={[reportStyles.value, { fontSize: 14, color: REPORT_COLORS.success }]}>
                    {landedCostTotal == null ? MISSING_VALUE : formatUsd(landedCostTotal)}
                  </Text>
                  {landedCostPartial && (
                    <Text style={reportStyles.text}>Not estimated: {landedCost.notEstimated.join(', ')}</Text>
                  )}
                </View>
              </View>
            </View>
            <Text style={[reportStyles.text, { color: REPORT_COLORS.muted, fontStyle: 'italic', fontSize: 8 }]}>
              {landedCost.disclaimer}
            </Text>
          </ReportSection>
        )}

        <ReportFooter
          disclaimer="Generated by eBatt.ai — duty rates are MFN estimates, verify with customs broker before shipment"
          reportId={metadata.reportId}
        />
      </Page>
    </Document>
  );
}
