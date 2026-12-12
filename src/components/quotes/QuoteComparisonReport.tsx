/**
 * Quote Comparison Report — @react-pdf Document component.
 * Generates a downloadable PDF comparing manufacturer bid responses for an RFQ.
 * Uses shared building blocks from src/lib/reports/ (EBATT-043-S1P1).
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { ReportHeader, ReportFooter, ReportTable, ReportSection } from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import type { SharedReportMetadata, ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
import type { QuoteResponse } from './QuoteResponseList';
import { formatCurrency, formatLeadTime } from './QuoteResponseList';
import type { ComparisonScore } from './ComparisonScoreBadge';
import type { ComparisonView } from './comparison-view';
import { formatWeightsLine } from './comparison-view';

/* ─── Props ─── */

interface QuoteComparisonReportProps {
  quote: {
    title: string;
    chemistry: string | null;
    systemVoltage: number | null;
    minCapacityAh: number | null;
    quantity: number;
    deliveryRegion: string | null;
    urgency: string;
    requirementsText: string | null;
  };
  responses: QuoteResponse[];
  metadata: SharedReportMetadata;
  comparison?: ComparisonView;
}

/* ─── Exported helpers (tested) ─── */

export function sortByPrice(responses: QuoteResponse[]): QuoteResponse[] {
  return [...responses].sort((a, b) => {
    if (a.totalPriceAmount == null && b.totalPriceAmount == null) return 0;
    if (a.totalPriceAmount == null) return 1;
    if (b.totalPriceAmount == null) return -1;
    return a.totalPriceAmount - b.totalPriceAmount;
  });
}

export function sortByLeadTime(responses: QuoteResponse[]): QuoteResponse[] {
  return [...responses].sort((a, b) => a.leadTimeDays - b.leadTimeDays);
}

export interface PriceRange {
  cheapest: string;
  mostExpensive: string;
  average: string;
  currency: string;
}

export function formatPriceRange(responses: QuoteResponse[]): PriceRange | null {
  const withPrice = responses.filter((r) => r.totalPriceAmount != null);
  if (withPrice.length === 0) return null;
  const sorted = sortByPrice(withPrice);
  const cheapest = sorted[0];
  const mostExpensive = sorted[sorted.length - 1];
  const sum = withPrice.reduce((acc, r) => acc + (r.totalPriceAmount ?? 0), 0);
  const avg = sum / withPrice.length;
  const currency = cheapest.unitPriceCurrency;
  return {
    cheapest: formatCurrency(cheapest.totalPriceAmount!, currency),
    mostExpensive: formatCurrency(mostExpensive.totalPriceAmount!, currency),
    average: formatCurrency(avg, currency),
    currency,
  };
}

export function formatRegion(region: string | null): string {
  if (!region) return '';
  return region.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ─── Column definitions ─── */

const COMPARISON_COLUMNS: ReportTableColumn[] = [
  { key: 'rank', header: '#', flex: 0.3, align: 'center' },
  { key: 'manufacturer', header: 'Manufacturer', flex: 1.5 },
  { key: 'score', header: 'Score', flex: 0.6, align: 'center' },
  { key: 'model', header: 'Model', flex: 1.2 },
  { key: 'chemistry', header: 'Chemistry', flex: 0.8 },
  { key: 'capacity', header: 'Capacity', flex: 0.8, align: 'right' },
  { key: 'voltage', header: 'Voltage', flex: 0.7, align: 'right' },
  { key: 'unitPrice', header: 'Unit Price', flex: 1, align: 'right' },
  { key: 'totalPrice', header: 'Total Price', flex: 1, align: 'right' },
  { key: 'leadTime', header: 'Lead Time', flex: 0.8 },
  { key: 'warranty', header: 'Warranty', flex: 0.7, align: 'center' },
  { key: 'meetsSpec', header: 'Spec', flex: 0.5, align: 'center' },
];

const DELIVERY_COLUMNS: ReportTableColumn[] = [
  { key: 'manufacturer', header: 'Manufacturer', flex: 1.5 },
  { key: 'leadTime', header: 'Lead Time', flex: 1 },
  { key: 'shipping', header: 'Shipping Method', flex: 1.2 },
  { key: 'shippingCost', header: 'Shipping Cost', flex: 1, align: 'right' },
];

const COMPLIANCE_COLUMNS: ReportTableColumn[] = [
  { key: 'manufacturer', header: 'Manufacturer', flex: 1.5 },
  { key: 'meetsSpec', header: 'Meets Spec', flex: 0.8, align: 'center' },
  { key: 'notes', header: 'Notes', flex: 3 },
];

/* ─── Row mappers ─── */

function toComparisonRow(r: QuoteResponse, score?: ComparisonScore): ReportTableRow {
  const rankLabel = score ? (score.isRecommended ? `#${score.rank} ★` : `#${score.rank}`) : '—';
  return {
    rank: rankLabel,
    manufacturer: r.manufacturerName,
    score: score ? `${Math.round(score.compositeScore)}` : '—',
    model: r.offeredModelName,
    chemistry: r.offeredChemistry,
    capacity: `${r.offeredCapacityAh} Ah`,
    voltage: `${r.offeredVoltage}V`,
    unitPrice: formatCurrency(r.unitPriceAmount, r.unitPriceCurrency),
    totalPrice: r.totalPriceAmount != null
      ? formatCurrency(r.totalPriceAmount, r.unitPriceCurrency)
      : '—',
    leadTime: formatLeadTime(r.leadTimeDays),
    warranty: r.warrantyYears != null ? `${r.warrantyYears}yr` : '—',
    meetsSpec: r.meetsSpec == null ? '—' : r.meetsSpec ? 'Yes' : 'No',
  };
}

function toDeliveryRow(r: QuoteResponse): ReportTableRow {
  return {
    manufacturer: r.manufacturerName,
    leadTime: formatLeadTime(r.leadTimeDays),
    shipping: r.shippingMethod ?? '—',
    shippingCost:
      r.shippingCostAmount != null && r.shippingCostCurrency
        ? formatCurrency(r.shippingCostAmount, r.shippingCostCurrency)
        : '—',
  };
}

function toComplianceRow(r: QuoteResponse): ReportTableRow {
  return {
    manufacturer: r.manufacturerName,
    meetsSpec: r.meetsSpec == null ? '—' : r.meetsSpec ? 'Yes' : 'No',
    notes: r.complianceNotes ?? '—',
  };
}

/* ─── Document ─── */

export default function QuoteComparisonReport({
  quote,
  responses,
  metadata,
  comparison,
}: QuoteComparisonReportProps): React.ReactElement {
  const comparisonScores = comparison?.scores;
  const hasScores = comparisonScores && Object.keys(comparisonScores).length > 0;
  const scoreSorted = hasScores
    ? [...responses].sort((a, b) => (comparisonScores[a.id]?.rank ?? 999) - (comparisonScores[b.id]?.rank ?? 999))
    : sortByPrice(responses);
  const deliverySorted = sortByLeadTime(responses);
  const priceRange = formatPriceRange(responses);

  const hasCompliance = responses.some(
    (r) => r.meetsSpec != null || r.complianceNotes != null,
  );

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={reportStyles.page}>
        <ReportHeader metadata={metadata} />

        {/* RFQ Summary */}
        <ReportSection title="RFQ Summary">
          <View style={reportStyles.row}>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Title</Text>
              <Text style={reportStyles.value}>{quote.title}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Chemistry</Text>
              <Text style={reportStyles.value}>{quote.chemistry ?? 'Any'}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>System Voltage</Text>
              <Text style={reportStyles.value}>
                {quote.systemVoltage ? `${quote.systemVoltage}V` : '—'}
              </Text>
            </View>
          </View>
          <View style={[reportStyles.row, { marginTop: 8 }]}>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Min Capacity</Text>
              <Text style={reportStyles.value}>
                {quote.minCapacityAh ? `${quote.minCapacityAh} Ah` : '—'}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Quantity</Text>
              <Text style={reportStyles.value}>{quote.quantity}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={reportStyles.label}>Region</Text>
              <Text style={reportStyles.value}>
                {formatRegion(quote.deliveryRegion) || '—'}
              </Text>
            </View>
          </View>
          {quote.requirementsText && (
            <View style={{ marginTop: 8 }}>
              <Text style={reportStyles.label}>Requirements</Text>
              <Text style={reportStyles.text}>{quote.requirementsText}</Text>
            </View>
          )}
        </ReportSection>

        {/* Response Comparison Table */}
        <ReportSection title={`Response Comparison (${responses.length} ${responses.length === 1 ? 'response' : 'responses'})${hasScores ? ' — Ranked by Score' : ''}`}>
          {hasScores && comparison && (
            <>
              <Text style={reportStyles.text}>
                Ranked by score: the weighted average of five criteria, each scored 0–100.
              </Text>
              <Text style={[reportStyles.text, { marginBottom: 6 }]}>
                Weights: {formatWeightsLine(comparison.weights)}
              </Text>
            </>
          )}
          <ReportTable
            columns={COMPARISON_COLUMNS}
            rows={scoreSorted.map((r) => toComparisonRow(r, comparisonScores?.[r.id]))}
          />
        </ReportSection>

        {/* Pricing Summary */}
        {priceRange && (
          <ReportSection title="Pricing Summary" bordered={false}>
            <View style={reportStyles.infoBox}>
              <View style={reportStyles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={reportStyles.label}>Lowest Total</Text>
                  <Text style={[reportStyles.value, { color: REPORT_COLORS.success }]}>
                    {priceRange.cheapest}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={reportStyles.label}>Highest Total</Text>
                  <Text style={reportStyles.value}>{priceRange.mostExpensive}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={reportStyles.label}>Average</Text>
                  <Text style={reportStyles.value}>{priceRange.average}</Text>
                </View>
              </View>
              {responses.some((r) => r.unitPriceCurrency !== priceRange.currency) && (
                <Text style={[reportStyles.text, { marginTop: 6, color: REPORT_COLORS.warning }]}>
                  Note: Responses include mixed currencies — prices are not directly comparable.
                </Text>
              )}
            </View>
          </ReportSection>
        )}

        {/* Delivery Comparison */}
        <ReportSection title="Delivery Comparison">
          <ReportTable
            columns={DELIVERY_COLUMNS}
            rows={deliverySorted.map(toDeliveryRow)}
          />
        </ReportSection>

        {/* Compliance Notes */}
        {hasCompliance && (
          <ReportSection title="Compliance Notes">
            <ReportTable
              columns={COMPLIANCE_COLUMNS}
              rows={responses.filter((r) => r.meetsSpec != null || r.complianceNotes != null).map(toComplianceRow)}
            />
          </ReportSection>
        )}

        <ReportFooter
          disclaimer="Generated by eBatt.ai — prices shown in original bid currency, no conversion applied"
          reportId={metadata.reportId}
        />
      </Page>
    </Document>
  );
}
