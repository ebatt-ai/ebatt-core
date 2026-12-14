/**
 * EBATT-814 — a goods anchor with no freight figure is a PARTIAL landed cost.
 *
 * The lines that depend on freight are not estimated (amount null, description
 * says why) and the total is null, never a $0.00 that hides the gap. A stated
 * `baseFreightUsd: 0` stays a COMPLETE estimate with a real zero.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import type {
  LandedCostBreakdown,
  LandedCostInput,
  LandedCostLineItem,
} from '@/lib/logistics/types';

const BASE = {
  originCountry: 'CN',
  chemistry: 'VRLA' as const,
  containerCount: 1,
  hazmatClass: '8' as const,
};

function line(result: LandedCostBreakdown, component: string): LandedCostLineItem {
  const item = result.lineItems.find((li) => li.component === component);
  expect(item, `line item ${component}`).toBeDefined();
  return item!;
}

function numericTotal(result: LandedCostBreakdown): number {
  return Math.round(
    result.lineItems.reduce((sum, li) => sum + (li.amount ?? 0), 0) * 100,
  ) / 100;
}

describe('calculateLandedCost — goods anchor without freight is partial (EBATT-814)', () => {
  it('marks the freight-dependent lines not estimated and returns a null total (US)', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      destinationCountry: 'US',
    });

    expect(line(result, 'Goods Value').amount).toBe(2000);
    expect(line(result, 'Base Freight').amount).toBeNull();
    expect(line(result, 'Fuel Surcharge').amount).toBeNull();
    expect(line(result, 'Marine Insurance').amount).toBeNull();
    expect(line(result, 'Import Duty').amount).toBe(70); // 3.5% of the FOB goods value
    expect(line(result, 'VAT/GST').amount).toBe(0); // US 0% rate is provably 0
    expect(line(result, 'Terminal Handling').amount).toBe(800);
    expect(line(result, 'Customs Clearance').amount).toBe(150);
    expect(line(result, 'Hazmat Surcharge').amount).toBe(150);

    expect(result.estimateComplete).toBe(false);
    expect(result.notEstimated).toEqual([
      'Base Freight',
      'Fuel Surcharge',
      'Marine Insurance',
    ]);
    expect(result.totalLandedCostUsd).toBeNull();
    expect(result.estimatedSubtotalUsd).toBe(3170);
    expect(result.estimatedSubtotalUsd).toBe(numericTotal(result));
  });

  it('treats a stated zero freight as complete, not as missing', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      baseFreightUsd: 0,
      destinationCountry: 'US',
    });

    expect(result.estimateComplete).toBe(true);
    expect(result.notEstimated).toEqual([]);
    expect(line(result, 'Base Freight').amount).toBe(0);
    expect(line(result, 'Fuel Surcharge').amount).toBe(0);
    expect(line(result, 'Marine Insurance').amount).toBe(7.02);
    expect(result.totalLandedCostUsd).toBe(result.estimatedSubtotalUsd);
    expect(typeof result.totalLandedCostUsd).toBe('number');
  });

  it('keeps a complete freight-inclusive goods anchor complete', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      baseFreightUsd: 3000,
      destinationCountry: 'US',
    });

    expect(result.estimateComplete).toBe(true);
    expect(result.notEstimated).toEqual([]);
    expect(line(result, 'Marine Insurance').amount).toBe(19.14);
    expect(result.totalLandedCostUsd).toBe(result.estimatedSubtotalUsd);
    expect(result.totalLandedCostUsd).toBeGreaterThan(0);
  });

  it('rejects a CIF anchor without freight with a named error, and still rejects no anchor', () => {
    expect(() =>
      calculateLandedCost({ ...BASE, cifValueUsd: 50000, destinationCountry: 'US' }),
    ).toThrow(/a CIF anchor requires baseFreightUsd/);
    expect(() => calculateLandedCost({ ...BASE, destinationCountry: 'US' })).toThrow(
      /requires cifValueUsd or goodsValueUsd/,
    );
  });

  it('keeps the CN indicative labels and marks its CIF-based duty and VAT not estimated', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      destinationCountry: 'CN',
    });

    expect(line(result, 'Import Duty').amount).toBeNull();
    expect(line(result, 'Import Duty').description).toBe(
      '10% (indicative) on CIF value (HS 8507.20, CN) (basis indicative) — not estimated (no freight figure)',
    );
    expect(line(result, 'VAT/GST').amount).toBeNull();
    expect(line(result, 'VAT/GST').description).toBe(
      '13% (indicative) on CIF + duty (CN) — not estimated (no freight figure)',
    );
    expect(line(result, 'Customs Clearance').description).toMatch(/ \(indicative\)$/);
    expect(line(result, 'Terminal Handling').description).not.toContain(' (indicative)');
    expect(result.notEstimated).toEqual([
      'Base Freight',
      'Fuel Surcharge',
      'Marine Insurance',
      'Import Duty',
      'VAT/GST',
    ]);
  });

  it('charges NZ duty at the cited 0% rate and marks only VAT not estimated', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      destinationCountry: 'NZ',
    });

    expect(line(result, 'Import Duty').amount).toBe(0);
    expect(line(result, 'Import Duty').description).toBe(
      '0% on CIF value (HS 8507.20, NZ) (basis indicative)',
    );
    expect(line(result, 'VAT/GST').amount).toBeNull();
    expect(line(result, 'VAT/GST').description).toBe(
      '15% on CIF + duty (NZ) — not estimated (no freight figure)',
    );
    expect(result.notEstimated).toEqual([
      'Base Freight',
      'Fuel Surcharge',
      'Marine Insurance',
      'VAT/GST',
    ]);
  });

  it('never writes amount 0 on a line whose description says not estimated', () => {
    const partialInputs: LandedCostInput[] = [
      { ...BASE, goodsValueUsd: 2000, destinationCountry: 'US' },
      { ...BASE, goodsValueUsd: 2000, destinationCountry: 'CN' },
      { ...BASE, goodsValueUsd: 2000, destinationCountry: 'NZ' },
    ];
    for (const input of partialInputs) {
      const result = calculateLandedCost(input);
      for (const item of result.lineItems) {
        if (item.description.includes('not estimated')) {
          expect(item.amount, `${item.component} on ${input.destinationCountry}`).not.toBe(0);
        }
      }
    }
  });

  it('keeps the complete goods sentence untouched when a provenance note is appended', () => {
    const result = calculateLandedCost({
      ...BASE,
      goodsValueUsd: 2000,
      baseFreightUsd: 3000,
      goodsValueNote: 'priced FOB',
      destinationCountry: 'US',
    });
    const description = line(result, 'Goods Value').description;

    expect(description.startsWith(
      'Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance',
    )).toBe(true);
    expect(description.endsWith('; priced FOB')).toBe(true);
    expect(description).not.toContain('not estimated');
  });
});
