/**
 * Tests for LogisticsReportPDF helper functions and prop shape validation.
 * The render-read cases below use the in-process @react-pdf harness: the
 * vitest environment is `node`, and renderText reads a real render back as
 * text (see ./reports/pdf-render-harness.ts).
 */
import { describe, it, expect } from 'vitest';
import {
  formatDimensions,
  formatUtilization,
  buildHazmatRows,
} from '../components/tools/LogisticsReportPDF';
import type {
  BatteryDimensions,
  HazmatClassification,
  LandedCostBreakdown,
} from '../lib/logistics/types';
import type { LogisticsInputSummary, LogisticsReportProps } from '../lib/reports/logistics-report-props';
import { logisticsDocument, makeLogisticsProps } from './reports/logistics-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './reports/pdf-render-harness';

/* ─── Test data factories ─── */

function makeHazmat(overrides: Partial<HazmatClassification> = {}): HazmatClassification {
  return {
    unNumber: 'UN3480',
    properShippingName: 'Lithium ion batteries',
    hazardClass: '9',
    packingGroup: 'II',
    requiredLabels: ['Class 9', 'Lithium Battery Mark', 'Cargo Aircraft Only', 'Overpack'],
    requiredDocuments: ['DGD', 'MSDS', 'Packing Certificate'],
    transportRestrictions: { sea: 'IMDG Code', road: 'ADR', air: 'IATA DGR' },
    specialProvisions: ['SP188', 'SP230', 'SP310'],
    ...overrides,
  };
}

function makeDimensions(overrides: Partial<BatteryDimensions> = {}): BatteryDimensions {
  return {
    lengthMm: 520,
    widthMm: 268,
    heightMm: 220,
    ...overrides,
  };
}

function makeInputSummary(overrides: Partial<LogisticsInputSummary> = {}): LogisticsInputSummary {
  return {
    chemistry: 'VRLA',
    batteryWeightKg: 65,
    quantity: 100,
    batteryDimensions: makeDimensions(),
    transportMode: 'sea',
    ...overrides,
  };
}

/* ─── formatDimensions ─── */

describe('formatDimensions', () => {
  it('formats standard dimensions', () => {
    expect(formatDimensions(makeDimensions())).toBe('520 × 268 × 220 mm');
  });

  it('formats zero dimensions', () => {
    expect(formatDimensions({ lengthMm: 0, widthMm: 0, heightMm: 0 })).toBe('0 × 0 × 0 mm');
  });

  it('formats large dimensions', () => {
    expect(formatDimensions({ lengthMm: 1200, widthMm: 800, heightMm: 600 })).toBe(
      '1200 × 800 × 600 mm',
    );
  });

  it('formats single-digit dimensions', () => {
    expect(formatDimensions({ lengthMm: 5, widthMm: 3, heightMm: 2 })).toBe('5 × 3 × 2 mm');
  });
});

/* ─── formatUtilization ─── */

describe('formatUtilization', () => {
  it('formats normal percentages', () => {
    expect(formatUtilization(78.5, 92.1)).toBe('Vol: 78.5% | Wt: 92.1%');
  });

  it('formats zero percentages', () => {
    expect(formatUtilization(0, 0)).toBe('Vol: 0.0% | Wt: 0.0%');
  });

  it('formats 100% utilization', () => {
    expect(formatUtilization(100, 100)).toBe('Vol: 100.0% | Wt: 100.0%');
  });

  it('formats greater than 100% (over-capacity edge case)', () => {
    expect(formatUtilization(105.3, 110.7)).toBe('Vol: 105.3% | Wt: 110.7%');
  });

  it('formats fractional percentages with precision', () => {
    expect(formatUtilization(33.333, 66.667)).toBe('Vol: 33.3% | Wt: 66.7%');
  });
});

/* ─── buildHazmatRows ─── */

describe('buildHazmatRows', () => {
  it('builds full row set from complete hazmat data', () => {
    const rows = buildHazmatRows(makeHazmat());
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({ field: 'UN Number', value: 'UN3480' });
    expect(rows[1]).toEqual({ field: 'Proper Shipping Name', value: 'Lithium ion batteries' });
    expect(rows[2]).toEqual({ field: 'Hazard Class', value: 'Class 9' });
    expect(rows[3]).toEqual({ field: 'Packing Group', value: 'PG II' });
    expect(rows[4]).toEqual({ field: 'Required Labels', value: 'Class 9, Lithium Battery Mark, Cargo Aircraft Only, Overpack' });
    expect(rows[5]).toEqual({ field: 'Required Documents', value: 'DGD, MSDS, Packing Certificate' });
    expect(rows[6]).toEqual({ field: 'Special Provisions', value: 'SP188, SP230, SP310' });
  });

  it('omits packing group when null', () => {
    const rows = buildHazmatRows(makeHazmat({ packingGroup: null }));
    const fields = rows.map((r) => r.field);
    expect(fields).not.toContain('Packing Group');
  });

  it('omits labels row when empty', () => {
    const rows = buildHazmatRows(makeHazmat({ requiredLabels: [] }));
    const fields = rows.map((r) => r.field);
    expect(fields).not.toContain('Required Labels');
  });

  it('omits documents row when empty', () => {
    const rows = buildHazmatRows(makeHazmat({ requiredDocuments: [] }));
    const fields = rows.map((r) => r.field);
    expect(fields).not.toContain('Required Documents');
  });

  it('omits special provisions row when empty', () => {
    const rows = buildHazmatRows(makeHazmat({ specialProvisions: [] }));
    const fields = rows.map((r) => r.field);
    expect(fields).not.toContain('Special Provisions');
  });

  it('builds minimal row set (no optional fields)', () => {
    const rows = buildHazmatRows(
      makeHazmat({
        packingGroup: null,
        requiredLabels: [],
        requiredDocuments: [],
        specialProvisions: [],
      }),
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.field)).toEqual([
      'UN Number',
      'Proper Shipping Name',
      'Hazard Class',
    ]);
  });

  it('formats VRLA hazmat correctly', () => {
    const vrlaHazmat = makeHazmat({
      unNumber: 'UN2800',
      properShippingName: 'Batteries, wet, non-spillable',
      hazardClass: '8',
      packingGroup: 'III',
      requiredLabels: ['Class 8 Corrosive'],
      requiredDocuments: ['DGD'],
      specialProvisions: ['SP238'],
    });
    const rows = buildHazmatRows(vrlaHazmat);
    expect(rows[0].value).toBe('UN2800');
    expect(rows[2].value).toBe('Class 8');
    expect(rows[3].value).toBe('PG III');
  });
});

/* ─── Prop shape validation ─── */

describe('LogisticsReportProps shape', () => {
  it('accepts full result with landed cost', () => {
    const props: LogisticsReportProps = {
      result: {
        hazmat: makeHazmat(),
        containerization: {
          containerType: '40ft',
          batteriesPerPallet: 8,
          stackingLevels: 2,
          palletsRequired: 13,
          containersRequired: 1,
          totalBatteriesLoaded: 100,
          volumeUtilizationPercent: 78.5,
          weightUtilizationPercent: 92.1,
          palletsPerContainer: 20,
          wastedCapacity: 4,
        },
        landedCost: {
          lineItems: [
            { component: 'Base Freight', amount: 3500, description: 'Ocean freight' },
            { component: 'Import Duty', amount: 119, description: '3.4% on CIF value' },
          ],
          totalLandedCostUsd: 5219,
          estimatedSubtotalUsd: 5219,
          estimateComplete: true,
          notEstimated: [],
          currency: 'USD',
          hsCode: '8507.10',
          dutyRatePercent: 3.4,
          taxRatePercent: 0,
          disclaimer: 'Estimates only — verify with customs broker',
        },
      },
      inputSummary: makeInputSummary({
        originCountry: 'CN',
        destinationCountry: 'US',
      }),
      metadata: {
        title: 'Logistics Assessment — VRLA 100 units',
        reportType: 'logistics_assessment',
        generatedAt: '2026-03-06T12:00:00Z',
        reportId: 'rpt-001',
      },
    };
    expect(props.result.hazmat.unNumber).toBe('UN3480');
    expect(props.result.landedCost).toBeDefined();
    expect(props.result.landedCost!.totalLandedCostUsd).toBe(5219);
    expect(props.inputSummary.originCountry).toBe('CN');
    expect(props.metadata.reportType).toBe('logistics_assessment');
  });

  it('accepts partial result without landed cost', () => {
    const props: LogisticsReportProps = {
      result: {
        hazmat: makeHazmat(),
        containerization: {
          containerType: '20ft',
          batteriesPerPallet: 4,
          stackingLevels: 1,
          palletsRequired: 25,
          containersRequired: 2,
          totalBatteriesLoaded: 100,
          volumeUtilizationPercent: 65.2,
          weightUtilizationPercent: 88.0,
          palletsPerContainer: 10,
          wastedCapacity: 0,
        },
      },
      inputSummary: makeInputSummary(),
      metadata: {
        title: 'Logistics Assessment — VRLA 100 units',
        reportType: 'logistics_assessment',
        generatedAt: '2026-03-06T12:00:00Z',
      },
    };
    expect(props.result.landedCost).toBeUndefined();
    expect(props.inputSummary.originCountry).toBeUndefined();
    expect(props.inputSummary.destinationCountry).toBeUndefined();
  });
});

describe('LogisticsInputSummary shape', () => {
  it('accepts all optional fields', () => {
    const summary = makeInputSummary({
      originCountry: 'CN',
      destinationCountry: 'DE',
    });
    expect(summary.originCountry).toBe('CN');
    expect(summary.destinationCountry).toBe('DE');
    expect(summary.chemistry).toBe('VRLA');
    expect(summary.transportMode).toBe('sea');
  });

  it('accepts no optional fields', () => {
    const summary = makeInputSummary();
    expect(summary.originCountry).toBeUndefined();
    expect(summary.destinationCountry).toBeUndefined();
    expect(summary.batteryWeightKg).toBe(65);
    expect(summary.quantity).toBe(100);
  });

  it('accepts all chemistry types', () => {
    const chemistries = ['VRLA', 'VLA', 'LiFePO4', 'NiCd', 'Li-ion NMC', 'Li-ion NCA', 'LTO'] as const;
    for (const chem of chemistries) {
      const summary = makeInputSummary({ chemistry: chem });
      expect(summary.chemistry).toBe(chem);
    }
  });

  it('accepts all transport modes', () => {
    const modes = ['sea', 'road', 'air'] as const;
    for (const mode of modes) {
      const summary = makeInputSummary({ transportMode: mode });
      expect(summary.transportMode).toBe(mode);
    }
  });
});

/* ─── Landed cost render: partial vs complete (EBATT-814) ─── */

function partialLandedCost(
  overrides: Partial<LandedCostBreakdown> = {},
): LandedCostBreakdown {
  return {
    lineItems: [
      {
        component: 'Goods Value',
        amount: 2000,
        description:
          'Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance',
      },
      {
        component: 'Base Freight',
        amount: null,
        description: 'Freight not estimated — supply a freight quote to complete the landed cost',
      },
      {
        component: 'Marine Insurance',
        amount: null,
        description:
          'Estimated at 0.35% of CIF value (part of CIF value) — not estimated (no freight figure)',
      },
    ],
    totalLandedCostUsd: null,
    estimatedSubtotalUsd: 2000,
    estimateComplete: false,
    notEstimated: ['Base Freight', 'Marine Insurance'],
    currency: 'USD',
    hsCode: '8507.20',
    dutyRatePercent: 3.4,
    taxRatePercent: 0,
    disclaimer: 'Estimates only — verify with customs broker',
    ...overrides,
  };
}

function withLandedCost(landedCost: LandedCostBreakdown): LogisticsReportProps {
  const base = makeLogisticsProps();
  return { ...base, result: { ...base.result, landedCost } };
}

describe('LogisticsReportPDF — landed cost completeness (EBATT-814)', () => {
  it(
    'labels a partial breakdown Estimated Subtotal and lists the unestimated lines',
    async () => {
      const text = await renderText(logisticsDocument(withLandedCost(partialLandedCost())));

      expect(text).toContain('Estimated Subtotal');
      expect(text).toContain('Not estimated: Base Freight, Marine Insurance');
      expect(text).toContain('not estimated');
      expect(text).not.toContain('$0.00');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'keeps Total Landed Cost for a complete breakdown',
    async () => {
      const text = await renderText(
        logisticsDocument(
          withLandedCost(
            partialLandedCost({
              totalLandedCostUsd: 3168,
              estimatedSubtotalUsd: 3168,
              estimateComplete: true,
              notEstimated: [],
            }),
          ),
        ),
      );

      expect(text).toContain('Total Landed Cost');
      expect(text).not.toContain('Estimated Subtotal');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders a pre-EBATT-814 stored row (no completeness fields) as complete',
    async () => {
      // A stored row written before EBATT-814: cast because the current type
      // requires the three fields the writer now always sets.
      const storedRow = {
        lineItems: [
          { component: 'Goods Value', amount: 2000, description: 'Goods value as supplied' },
          { component: 'Base Freight', amount: 3000, description: 'Ocean/air freight cost' },
        ],
        totalLandedCostUsd: 5000,
        currency: 'USD',
        hsCode: '8507.20',
        dutyRatePercent: 3.4,
        taxRatePercent: 0,
        disclaimer: 'Estimates only — verify with customs broker',
      } as unknown as LandedCostBreakdown;

      const text = await renderText(logisticsDocument(withLandedCost(storedRow)));

      expect(text).toContain('Total Landed Cost');
      expect(text).toContain('$5,000.00');
    },
    RENDER_TIMEOUT_MS,
  );
});
