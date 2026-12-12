/**
 * EBATT-429 Sprint 3 — props fixtures and DERIVED content oracles for the
 * report surfaces this sprint converted to `wrap={sectionWrap(n)}`:
 * `PurchaseOrderPDF` and `EN50272ComplianceCert` here, plus the shared
 * `ExpectedSection` / `rowStrings` that `./dc-system-report-fixture` reuses for
 * the third (`DcSystemConfigReportPDF`, split out for the same line cap).
 *
 * WHY A SEPARATE FILE. Same seam Sprint 2 split along: `./ieee485-record-fixture`
 * holds the Calculation Record's props + oracle and `./calculation-record-content.test.ts`
 * holds its one case. Three surfaces' worth of props do not fit beside their
 * cases under `.claude/rules/quality-gates.md`'s 300-line cap, and a failure
 * that points at a fixture should not have to be dug out of a test file.
 *
 * WHAT "DERIVED" MEANS HERE, because it is the whole point. Every expected
 * string is produced by calling the SAME builder the document renders from —
 * never hand-listed. A hand-written expectation agrees with itself, so it
 * cannot notice a row the document stopped rendering; that is precisely the
 * hole Sprint 2 closed for the Calculation Record and this file closes for the
 * other three. Add a row to `buildPartyRows` and the Purchase Order oracle
 * demands it WITHOUT the test being edited.
 *
 * WHAT THESE ORACLES DO NOT PROVE. They render each real document at its own
 * fixed geometry, and none of these documents necessarily places a section
 * inside the measured drop band. So a polarity inversion of `sectionWrap` would
 * likely leave them GREEN. They are the CONTENT guard; the polarity guard is
 * `report-section-threshold.test.ts`'s swept case. The two are not
 * interchangeable and neither substitutes for the other.
 *
 * NON-VACUOUS BY CONSTRUCTION. The fixtures deliberately populate the optional
 * fields so the conditional branches actually fire: `buildPricingRows` returns
 * its full 7 rows, `buildTermsRows` returns 5 (never the "no specific terms"
 * fallback that would mask all five optional rows), `buildRoomParamsRows`
 * returns 6 via the Natural-ventilation branch, `buildVentilationResultsRows`
 * returns 6 via the non-zero forced-flow branch, and `results.recommendations`
 * is non-empty. Those counts are ASSERTED in the cases, so a fixture edited
 * into vacuity fails rather than quietly testing less.
 *
 * NOT collected as a suite: vitest's default glob only picks up `*.test.ts`.
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { SharedReportMetadata, ReportTableRow } from '@/lib/reports/types';

import PurchaseOrderPDF, {
  buildPoSummaryRows,
  buildPartyRows,
  buildSpecRows,
  buildPricingRows,
  buildTermsRows,
} from '@/components/quotes/PurchaseOrderPDF';
import type { PurchaseOrderPDFProps } from '@/components/quotes/PurchaseOrderPDF';
import type { QuoteResponse } from '@/components/quotes/QuoteResponseList';

import EN50272ComplianceCert, {
  buildBatteryParamsRows,
  buildRoomParamsRows,
  buildVentilationResultsRows,
} from '@/components/tools/EN50272ComplianceCert';
import type { EN50272ComplianceCertProps } from '@/components/tools/EN50272ComplianceCert';

import { HydrogenReport } from '@/components/tools/HydrogenVentingPDFReport';
import type { HydrogenVentingPDFReportProps } from '@/generated/types';

/** One section's worth of strings the rendered document must contain. */
export interface ExpectedSection {
  section: string;
  strings: string[];
}

/** Both cells of every row — a dropped VALUE is as much a defect as a dropped label. */
export function rowStrings(rows: ReportTableRow[], labelKey: string): string[] {
  return rows.flatMap((r) => [String(r[labelKey]), String(r.value)]);
}

/* ─────────────────────── Purchase Order ─────────────────────── */

/**
 * Every optional field is populated on purpose: `shippingMethod` +
 * `shippingCostAmount`/`Currency` take `buildPricingRows` to 7,
 * `manufacturerEmail` takes `buildPartyRows` to 4, and all five of
 * `warrantyYears`/`paymentTerms`/`conditionsText`/`validUntil`/`complianceNotes`
 * take `buildTermsRows` to 5 rather than its one-row fallback.
 */
export function makeQuoteResponse(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    id: 'resp-1',
    manufacturerName: 'Acme Cells',
    offeredModelName: 'AC-200X',
    offeredChemistry: 'LFP',
    offeredCapacityAh: 200,
    offeredVoltage: 48,
    unitPriceAmount: 1250,
    unitPriceCurrency: 'USD',
    totalPriceAmount: 25000,
    quantityOffered: 20,
    leadTimeDays: 45,
    shippingCostAmount: 900,
    shippingCostCurrency: 'USD',
    shippingMethod: 'Sea freight FOB Singapore',
    incoterm: 'CIF',
    originCountry: 'CN',
    warrantyYears: 5,
    warrantyTerms: 'Pro-rata after year three',
    paymentTerms: '30% deposit, balance on delivery',
    validUntil: 1_760_000_000,
    conditionsText: 'Subject to final site survey',
    meetsSpec: true,
    complianceNotes: 'IEC 62619 certified',
    batterySnapshotJson: '{}',
    status: 'accepted',
    submittedAt: 1_755_000_000,
    createdAt: 1_754_000_000,
    ...overrides,
  };
}

export function makePurchaseOrderProps(
  overrides: Partial<PurchaseOrderPDFProps> = {},
): PurchaseOrderPDFProps {
  return {
    poNumber: 'PO-2026-0042',
    acceptedAt: 1_756_000_000,
    quoteId: 'quote-8817',
    quoteTitle: '48V 200Ah LFP String',
    buyerName: 'Northwind Utilities',
    buyerEmail: 'procurement@northwind.example',
    response: makeQuoteResponse(),
    manufacturerCompanyName: 'Acme Cells Pte Ltd',
    manufacturerEmail: 'sales@acme.example',
    metadata: {
      title: 'Purchase Order',
      reportType: 'purchase_order',
      generatedAt: '2026-08-20',
      projectName: 'Northwind BESS',
      engineerName: 'Test Engineer',
      reportId: 'PO-1',
    } satisfies SharedReportMetadata,
    pro: false,
    ...overrides,
  };
}

export function purchaseOrderDocument(
  props: PurchaseOrderPDFProps,
): React.ReactElement<DocumentProps> {
  return React.createElement(PurchaseOrderPDF, props) as React.ReactElement<DocumentProps>;
}

export function expectedPurchaseOrderStrings(
  props: PurchaseOrderPDFProps,
): ExpectedSection[] {
  const { poNumber, acceptedAt, quoteId, buyerName, buyerEmail } = props;
  const { manufacturerCompanyName, manufacturerEmail, response } = props;
  return [
    {
      section: 'Purchase Order',
      strings: rowStrings(buildPoSummaryRows(poNumber, acceptedAt, quoteId), 'field'),
    },
    {
      section: 'Parties',
      strings: rowStrings(
        buildPartyRows(buyerName, buyerEmail, manufacturerCompanyName, manufacturerEmail),
        'field',
      ),
    },
    {
      section: 'Battery Specification',
      strings: rowStrings(buildSpecRows(response), 'field'),
    },
    {
      section: 'Pricing & Delivery',
      strings: rowStrings(buildPricingRows(response), 'field'),
    },
    {
      section: 'Terms & Conditions',
      strings: rowStrings(buildTermsRows(response), 'field'),
    },
  ];
}

/* ─────────────────────── EN 50272-2 certificate ─────────────────────── */

export function makeEN50272Props(
  overrides: Partial<EN50272ComplianceCertProps> = {},
): EN50272ComplianceCertProps {
  return {
    metadata: {
      title: 'EN 50272-2 Compliance Certificate',
      reportType: 'en50272_compliance',
      generatedAt: '2026-08-20',
      projectName: 'Northwind Battery Room',
      engineerName: 'Test Engineer',
      reportId: 'EN-1',
    } satisfies SharedReportMetadata,
    batteryParams: {
      batteryType: 'VRLA - AGM',
      chargingMethod: 'Float',
      numCells: 60,
      capacity: 200,
      dilutionFactor: 2,
      gasEvolutionCurrent: 0.012,
    },
    // 'Natural' fires the heightDifference branch => 6 rows, not 5.
    roomParams: {
      length: 10,
      width: 8,
      height: 3,
      roomVolume: 240,
      ventilationType: 'Natural',
      heightDifference: 1.5,
      ambientTemp: 25,
      altitude: 0,
    },
    results: {
      hydrogenProduction: '0.000720',
      naturalVentFlow: '0.180',
      // non-'0.000' fires the forced-flow branch => 6 rows, not 5.
      forcedVentFlow: '0.240',
      naturalAirChanges: '0.0008',
      forcedAirChanges: '0.0011',
      apertureArea: '105.0',
      requiredDiameter: '11.6',
      adjustedOneFanFlow: '0.260',
      perFanFlow: '0.260',
      totalFansWithRedundancy: '2',
      isCompliant: true,
      safetyMargin: '5.0',
      // Non-empty on purpose: an empty array would make the recommendations leg
      // of the oracle pass over nothing.
      recommendations: [
        'Verify forced ventilation interlock trips the charger on fan failure.',
        'Re-measure aperture free area after louvre installation.',
      ],
    },
    pro: false,
    ...overrides,
  };
}

export function en50272Document(
  props: EN50272ComplianceCertProps,
): React.ReactElement<DocumentProps> {
  return React.createElement(
    EN50272ComplianceCert,
    props,
  ) as React.ReactElement<DocumentProps>;
}

export function expectedEN50272Strings(
  props: EN50272ComplianceCertProps,
): ExpectedSection[] {
  const { batteryParams, roomParams, results } = props;
  return [
    {
      section: 'Battery Installation Parameters',
      strings: rowStrings(buildBatteryParamsRows(batteryParams), 'parameter'),
    },
    {
      section: 'Room & Ventilation Parameters',
      strings: rowStrings(buildRoomParamsRows(roomParams), 'parameter'),
    },
    {
      section: 'Ventilation Results',
      strings: rowStrings(buildVentilationResultsRows(results), 'parameter'),
    },
    {
      // Left at the `wrap` default this sprint (prose geometry, see the comment
      // at the call site) — but still rendered, so still asserted. If Sprint 4's
      // conversion ever clamps it, these recommendations go missing and this
      // fails.
      section: 'EN 50272-2 Compliance Checklist',
      strings: [...results.recommendations],
    },
  ];
}

/* ─────────────────────── Hydrogen venting report (EBATT-819) ─────────────────────── */

/**
 * EBATT-819 Sprint 2 — a small VRLA/Float/24-cell/100 Ah fixture whose reported
 * aperture is exactly the 100 cm² floor, so both new disclosure strings render.
 * `apertureArea: '100.0'` + `isCompliant: true` keep the hydrogen report's
 * compliant branch and its floor disclosure. This is a test fixture, exempt
 * from the 300-line sizing cap.
 */
export function makeHydrogenVentingProps(
  overrides: Partial<HydrogenVentingPDFReportProps> = {},
): HydrogenVentingPDFReportProps {
  return {
    tier: 'submission',
    reportId: 'H2-1',
    pro: false,
    projectName: 'Northwind Battery Room',
    location: 'Test Site',
    batteryParams: {
      batteryType: 'VRLA',
      chargingMethod: 'Float',
      numCells: 24,
      capacity: 100,
      dilutionFactor: 2,
      gasEvolutionCurrent: 0.012,
    },
    roomParams: {
      length: 5,
      width: 4,
      height: 3,
      roomVolume: 60,
      ventilationType: 'Natural',
      heightDifference: 1.5,
      ambientTemp: 25,
      altitude: 0,
    },
    results: {
      hydrogenProduction: '0.0024',
      naturalVentFlow: '0.12',
      forcedVentFlow: '0.000',
      naturalAirChanges: '0.0020',
      forcedAirChanges: '0.0000',
      apertureArea: '100.0',
      requiredDiameter: '11.3',
      adjustedOneFanFlow: '0.000',
      perFanFlow: '0.000',
      totalFansWithRedundancy: '1',
      isCompliant: true,
      safetyMargin: '0.0',
      recommendations: ['Maintain natural ventilation openings.'],
    },
    ...overrides,
  };
}

export function hydrogenReportDocument(
  props: HydrogenVentingPDFReportProps,
): React.ReactElement<DocumentProps> {
  return React.createElement(HydrogenReport, props) as React.ReactElement<DocumentProps>;
}
