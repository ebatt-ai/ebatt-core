/**
 * Purchase Order PDF — @react-pdf Document component.
 * Generates a downloadable PO after a buyer accepts a manufacturer's bid.
 * Uses shared building blocks from src/lib/reports/ (EBATT-043-S1P1).
 *
 * EBATT-047 Phase 3.
 */
import React from 'react';
import { Document, Page } from '@react-pdf/renderer';
import {
  ReportHeader,
  ReportFooter,
  ReportTable,
  ReportSection,
  sectionWrap,
} from '@/lib/reports/components';
import { reportStyles } from '@/lib/reports/styles';
import { reportDateLabel } from '@/lib/reports/report-date';
import { Watermark } from '@/lib/pdf/watermark';
import type { SharedReportMetadata, ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
import type { QuoteResponse } from './QuoteResponseList';
import { formatCurrency } from './QuoteResponseList';

/* ─── Props ─── */

export interface PurchaseOrderPDFProps {
  poNumber: string;
  acceptedAt: number;
  quoteId: string;
  quoteTitle: string;
  buyerName: string | null;
  buyerEmail: string;
  response: QuoteResponse;
  manufacturerCompanyName: string;
  manufacturerEmail: string | null;
  metadata: SharedReportMetadata;
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/* ─── Column definitions ─── */

const TWO_COL: ReportTableColumn[] = [
  { key: 'field', header: 'Field', flex: 1.2 },
  { key: 'value', header: 'Value', flex: 2 },
];

/* ─── Exported helpers (tested) ─── */

export function formatPoDate(unixTimestamp: number): string {
  return reportDateLabel(unixTimestamp * 1000);
}

export function buildPoSummaryRows(
  poNumber: string,
  acceptedAt: number,
  quoteId: string,
): ReportTableRow[] {
  return [
    { field: 'PO Number', value: poNumber },
    { field: 'Date Issued', value: formatPoDate(acceptedAt) },
    { field: 'Quote Reference', value: quoteId },
    { field: 'Status', value: 'Accepted' },
  ];
}

export function buildPartyRows(
  buyerName: string | null,
  buyerEmail: string,
  manufacturerName: string,
  manufacturerEmail: string | null,
): ReportTableRow[] {
  const rows: ReportTableRow[] = [
    { field: 'Buyer', value: buyerName ?? buyerEmail },
    { field: 'Buyer Email', value: buyerEmail },
    { field: 'Manufacturer', value: manufacturerName },
  ];
  if (manufacturerEmail) {
    rows.push({ field: 'Manufacturer Email', value: manufacturerEmail });
  }
  return rows;
}

export function buildSpecRows(response: QuoteResponse): ReportTableRow[] {
  return [
    { field: 'Model', value: response.offeredModelName },
    { field: 'Chemistry', value: response.offeredChemistry },
    { field: 'Capacity', value: `${response.offeredCapacityAh} Ah` },
    { field: 'Voltage', value: `${response.offeredVoltage}V` },
  ];
}

export function buildPricingRows(response: QuoteResponse): ReportTableRow[] {
  const rows: ReportTableRow[] = [
    { field: 'Unit Price', value: formatCurrency(response.unitPriceAmount, response.unitPriceCurrency) },
    { field: 'Quantity', value: response.quantityOffered },
    {
      field: 'Total Price',
      value: response.totalPriceAmount != null
        ? formatCurrency(response.totalPriceAmount, response.unitPriceCurrency)
        : formatCurrency(response.unitPriceAmount * response.quantityOffered, response.unitPriceCurrency),
    },
    { field: 'Currency', value: response.unitPriceCurrency },
    { field: 'Lead Time', value: `${response.leadTimeDays} days` },
  ];
  if (response.shippingMethod) {
    rows.push({ field: 'Shipping Method', value: response.shippingMethod });
  }
  if (response.shippingCostAmount != null && response.shippingCostCurrency) {
    rows.push({
      field: 'Shipping Cost',
      value: formatCurrency(response.shippingCostAmount, response.shippingCostCurrency),
    });
  }
  return rows;
}

export function buildTermsRows(response: QuoteResponse): ReportTableRow[] {
  const rows: ReportTableRow[] = [];
  if (response.warrantyYears != null) {
    rows.push({
      field: 'Warranty',
      value: `${response.warrantyYears} ${response.warrantyYears === 1 ? 'year' : 'years'}${response.warrantyTerms ? ` — ${response.warrantyTerms}` : ''}`,
    });
  }
  if (response.paymentTerms) {
    rows.push({ field: 'Payment Terms', value: response.paymentTerms });
  }
  if (response.conditionsText) {
    rows.push({ field: 'Conditions', value: response.conditionsText });
  }
  if (response.validUntil != null) {
    rows.push({ field: 'Valid Until', value: formatPoDate(response.validUntil) });
  }
  if (response.complianceNotes) {
    rows.push({ field: 'Compliance Notes', value: response.complianceNotes });
  }
  if (rows.length === 0) {
    rows.push({ field: 'Terms', value: 'No specific terms provided' });
  }
  return rows;
}

/* ─── Document ─── */

export default function PurchaseOrderPDF({
  poNumber,
  acceptedAt,
  quoteId,
  quoteTitle,
  buyerName,
  buyerEmail,
  response,
  manufacturerCompanyName,
  manufacturerEmail,
  metadata,
  pro = false,
}: PurchaseOrderPDFProps): React.ReactElement {
  // EBATT-429 Sprint 3. Each builder is hoisted to a const so the SAME array
  // supplies both the rows and the count fed to `sectionWrap` — one call, no
  // double evaluation, and no way for the count to drift from the data. Every
  // one of these five sections is hard-bounded well under
  // MAX_ATOMIC_SECTION_ROWS (max is buildPricingRows at 7), so they all render
  // atomic today; `sectionWrap` is still the idiom rather than a literal
  // `false`, because only this form goes red if the polarity is ever inverted.
  const poSummaryRows = buildPoSummaryRows(poNumber, acceptedAt, quoteId);
  const partyRows = buildPartyRows(
    buyerName,
    buyerEmail,
    manufacturerCompanyName,
    manufacturerEmail,
  );
  const specRows = buildSpecRows(response);
  const pricingRows = buildPricingRows(response);
  const termsRows = buildTermsRows(response);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />

        {/* Section 1: PO Summary */}
        <ReportSection
          title={`Purchase Order: ${poNumber}`}
          wrap={sectionWrap(poSummaryRows.length)}
        >
          <ReportTable columns={TWO_COL} rows={poSummaryRows} />
        </ReportSection>

        {/* Section 2: Parties */}
        <ReportSection title="Parties" wrap={sectionWrap(partyRows.length)}>
          <ReportTable columns={TWO_COL} rows={partyRows} />
        </ReportSection>

        {/* Section 3: Battery Specification */}
        <ReportSection
          title={`Battery Specification — ${quoteTitle}`}
          wrap={sectionWrap(specRows.length)}
        >
          <ReportTable columns={TWO_COL} rows={specRows} />
        </ReportSection>

        {/* Section 4: Pricing & Delivery */}
        <ReportSection title="Pricing & Delivery" wrap={sectionWrap(pricingRows.length)}>
          <ReportTable columns={TWO_COL} rows={pricingRows} />
        </ReportSection>

        {/* Section 5: Terms & Conditions */}
        <ReportSection title="Terms & Conditions" wrap={sectionWrap(termsRows.length)}>
          <ReportTable columns={TWO_COL} rows={termsRows} />
        </ReportSection>

        <ReportFooter
          disclaimer="Generated by eBatt.ai — this document serves as a purchase order confirmation"
          reportId={metadata.reportId}
        />
      </Page>
    </Document>
  );
}
