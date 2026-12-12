/**
 * EBATT-429 Sprint 4 — props fixture and DERIVED content oracle for
 * `LogisticsReportPDF`, the first LANDSCAPE surface this spec has converted.
 *
 * Same shape as `./dc-system-report-fixture` and `./report-surfaces-fixtures`,
 * and split into its own file for the same reason: one file per surface, under
 * `.claude/rules/quality-gates.md`'s 300-line cap.
 *
 * WHAT "DERIVED" MEANS HERE. Every expected string is produced by calling the
 * SAME builder the document renders from (`buildHazmatRows`,
 * `buildContainerRows`, `buildLandedCostRows`) — never hand-listed. Add a row to
 * a builder and this oracle demands it WITHOUT the test being edited; that is
 * what makes it able to notice a row the document stopped rendering.
 * `buildContainerRows` and `buildLandedCostRows` were module-private before this
 * sprint and are exported purely so the oracle can reach them — a zero-behaviour
 * change, matching the `METHOD_ITEMS` / `buildRequirementRows` precedent.
 *
 * NON-VACUOUS BY CONSTRUCTION. The hazmat fixture fires ALL FOUR of
 * `buildHazmatRows`' conditional pushes (`packingGroup`, `requiredLabels`,
 * `requiredDocuments`, `specialProvisions`) so it returns its full 7 rows rather
 * than the 3-row floor, and `hazardClass` is `'9'` so the warning box renders
 * too. Those counts are ASSERTED in the cases, so a fixture edited back onto the
 * short branches fails loudly instead of quietly covering less.
 *
 * NOT collected as a suite: vitest's default glob only picks up `*.test.ts`.
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { SharedReportMetadata, ReportTableRow } from '@/lib/reports/types';
import type {
  HazmatClassification,
  LandedCostBreakdown,
  LandedCostLineItem,
} from '@/lib/logistics/types';
import type { LogisticsReportProps } from '@/lib/reports/logistics-report-props';
import LogisticsReportPDF, {
  buildHazmatRows,
  buildContainerRows,
  buildLandedCostRows,
} from '@/components/tools/LogisticsReportPDF';
import type { ExpectedSection } from './report-surfaces-fixtures';

/**
 * Every cell of every row — a dropped VALUE is as much a defect as a dropped
 * label.
 *
 * Deliberately NOT `rowStrings(rows, labelKey)` from `./report-surfaces-fixtures`:
 * that helper returns `[String(r[labelKey]), String(r.value)]`, and
 * `buildLandedCostRows` emits `{component, amount, description}` with no `value`
 * key — so it would assert the literal string "undefined" is present and fail
 * for entirely the wrong reason. This reads whatever keys the row actually has.
 */
export function allCells(rows: ReportTableRow[]): string[] {
  return rows.flatMap((r) => Object.values(r).map(String));
}

/** All four conditional pushes fired => `buildHazmatRows` returns its full 7 rows. */
const HAZMAT: HazmatClassification = {
  unNumber: 'UN3480',
  properShippingName: 'Lithium ion batteries',
  hazardClass: '9',
  packingGroup: 'II',
  requiredLabels: ['Class 9 Lithium Battery', 'Cargo Aircraft Only'],
  requiredDocuments: ['Dangerous Goods Declaration', 'Air Waybill'],
  transportRestrictions: {
    sea: 'IMDG stowage category A',
    road: 'ADR tunnel restriction code E',
    air: 'IATA Packing Instruction 965 Section IA',
  },
  specialProvisions: ['SP188', 'SP230', 'SP348'],
};

/** `n` line items with UNIQUE component names, so presence is per-row distinctive. */
export function makeLineItems(n: number): LandedCostLineItem[] {
  return Array.from({ length: n }, (_, i) => ({
    component: `Line Item ${String(i + 1).padStart(2, '0')} of ${n}`,
    amount: 1000 + i,
    description: `Cost component ${i + 1}`,
  }));
}

function makeLandedCost(lineItems: LandedCostLineItem[]): LandedCostBreakdown {
  const estimatedSubtotalUsd = lineItems.reduce((sum, li) => sum + (li.amount ?? 0), 0);
  return {
    lineItems,
    totalLandedCostUsd: estimatedSubtotalUsd,
    estimatedSubtotalUsd,
    estimateComplete: lineItems.every((li) => li.amount != null),
    notEstimated: lineItems.filter((li) => li.amount == null).map((li) => li.component),
    currency: 'USD',
    hsCode: '8507.60.0020',
    dutyRatePercent: 3.4,
    taxRatePercent: 7.5,
    disclaimer:
      'Duty rates are MFN estimates. Verify with a licensed customs broker before shipment.',
  };
}

export function makeLogisticsProps(
  overrides: Partial<LogisticsReportProps> = {},
): LogisticsReportProps {
  return {
    result: {
      hazmat: HAZMAT,
      containerization: {
        containerType: '40ft_hc',
        batteriesPerPallet: 24,
        stackingLevels: 3,
        palletsRequired: 18,
        containersRequired: 2,
        totalBatteriesLoaded: 432,
        volumeUtilizationPercent: 82.4,
        weightUtilizationPercent: 71.9,
        palletsPerContainer: 10,
        wastedCapacity: 8,
      },
      landedCost: makeLandedCost(makeLineItems(4)),
    },
    inputSummary: {
      chemistry: 'LiFePO4',
      batteryWeightKg: 62.5,
      quantity: 432,
      batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
      transportMode: 'sea',
      originCountry: 'CN',
      destinationCountry: 'US',
    },
    metadata: {
      title: 'Logistics Assessment',
      reportType: 'logistics_assessment',
      generatedAt: '2026-08-20',
      projectName: 'Northwind Shipment',
      engineerName: 'Test Engineer',
      reportId: 'LOG-1',
    } satisfies SharedReportMetadata,
    pro: false,
    ...overrides,
  };
}

/** The same props with `n` landed-cost line items, for the above-threshold case. */
export function makeLogisticsPropsWithLineItems(n: number): LogisticsReportProps {
  const base = makeLogisticsProps();
  return {
    ...base,
    result: { ...base.result, landedCost: makeLandedCost(makeLineItems(n)) },
  };
}

export function logisticsDocument(
  props: LogisticsReportProps,
): React.ReactElement<DocumentProps> {
  return React.createElement(
    LogisticsReportPDF,
    props,
  ) as React.ReactElement<DocumentProps>;
}

export function expectedLogisticsStrings(props: LogisticsReportProps): ExpectedSection[] {
  const { hazmat, containerization, landedCost } = props.result;
  return [
    { section: 'Hazmat Classification', strings: allCells(buildHazmatRows(hazmat)) },
    {
      section: 'Containerization Plan',
      strings: allCells(buildContainerRows(containerization)),
    },
    {
      section: 'Landed Cost Breakdown',
      strings: landedCost ? allCells(buildLandedCostRows(landedCost)) : [],
    },
  ];
}
