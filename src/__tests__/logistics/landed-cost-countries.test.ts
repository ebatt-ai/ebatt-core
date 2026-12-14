/**
 * EBATT-BUGFIX-3441 — landed cost for the EU, GB and countries outside the rate table.
 *
 * Covers the one normaliser (`resolveDestination`), the nullable rate lookups, the
 * display helpers ("not available" for a resolved-but-missing rate), and the issue's
 * shipment priced for EU, GB vs UK, DE (EU duty, no VAT), CA (neither) and JP (a real 0%).
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import {
  resolveDestination,
  getImportDutyRate,
  getVatGstRate,
  formatDutyRate,
  formatVatRate,
  type SupportedCountry,
} from '@/lib/logistics/hs-codes';
import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import type { LandedCostBreakdown, LandedCostInput } from '@/lib/logistics/types';

/** The issue's shipment: VRLA, 40 units, CN origin, CIF 12,500, base freight 2,000. */
function shipment(destinationCountry: string): LandedCostInput {
  return {
    chemistry: 'VRLA',
    originCountry: 'CN',
    destinationCountry,
    baseFreightUsd: 2000,
    cifValueUsd: 12500,
    containerCount: 1,
    hazmatClass: '8',
  };
}

function line(result: LandedCostBreakdown, component: string) {
  const item = result.lineItems.find((li) => li.component === component);
  expect(item, `line item ${component}`).toBeDefined();
  return item!;
}

describe('resolveDestination (EBATT-BUGFIX-3441)', () => {
  const CASES: Array<[string | undefined, SupportedCountry | null, SupportedCountry | null]> = [
    ['US', 'US', 'US'],
    ['us', 'US', 'US'],
    [' UK ', 'UK', 'UK'],
    ['GB', 'UK', 'UK'],
    ['gb', 'UK', 'UK'],
    ['EU', 'EU', 'EU'],
    ['DE', 'EU', null],
    ['FR', 'EU', null],
    ['NL', 'EU', null],
    ['GR', 'EU', null],
    ['EL', 'EU', null],
    ['HU', 'EU', null],
    ['CA', null, null],
    ['BR', null, null],
    ['ZZ', null, null],
    ['', null, null],
    [undefined, null, null],
  ];

  it.each(CASES)('%s resolves to duty %s / VAT %s', (input, duty, vat) => {
    expect(resolveDestination(input)).toEqual({ duty, vat });
  });
});

describe('nullable rate lookups (EBATT-BUGFIX-3441)', () => {
  it('resolves EU member states and GB for duty', () => {
    expect(getImportDutyRate('8507.20', 'DE')).toBe(3.7);
    expect(getImportDutyRate('8507.20', 'GB')).toBe(2);
    expect(getImportDutyRate('8507.20', 'uk')).toBe(2);
  });

  it('returns null for an unknown destination or HS code', () => {
    expect(getImportDutyRate('8507.20', 'CA')).toBeNull();
    expect(getImportDutyRate('8507.20', 'ZZ')).toBeNull();
    expect(getImportDutyRate('9999.99', 'US')).toBeNull();
  });

  it('returns null VAT for an EU member state but the UK and EU rows for GB/EU', () => {
    expect(getVatGstRate('DE')).toBeNull();
    expect(getVatGstRate('GB')).toBe(20);
    expect(getVatGstRate('EU')).toBe(21);
    expect(getVatGstRate('US')).toBe(0);
    expect(getVatGstRate('CA')).toBeNull();
  });
});

describe('format helpers (EBATT-BUGFIX-3441)', () => {
  it('labels a resolved destination from its rate row', () => {
    expect(formatDutyRate(3.7, 'DE')).toBe('3.7% (indicative)');
    expect(formatDutyRate(2, 'GB')).toBe('2% (indicative)');
    expect(formatDutyRate(0, 'JP')).toBe('0% (indicative)');
    expect(formatVatRate(20, 'GB')).toBe('20% (indicative)');
  });

  it('says "not available" when the destination has no rate row', () => {
    expect(formatDutyRate(0, 'CA')).toBe('not available');
    expect(formatVatRate(0, 'DE')).toBe('not available');
  });

  it('keeps the pinned absent-country and absent-rate cases', () => {
    expect(formatDutyRate(0, undefined)).toBe('0% (indicative)');
    expect(formatVatRate(21, undefined)).toBe('21% (indicative)');
  });
});

describe('calculateLandedCost — the issue shipment (EBATT-BUGFIX-3441)', () => {
  it('prices the EU at 3.7% duty and 21% VAT with a complete total', () => {
    const result = calculateLandedCost(shipment('EU'));
    const duty = line(result, 'Import Duty');
    expect(duty.amount).toBe(462.5);
    expect(duty.description).toBe(
      '3.7% (indicative) on CIF value (HS 8507.20, EU) (basis indicative)',
    );
    const vat = line(result, 'VAT/GST');
    expect(vat.amount).toBe(2722.13);
    expect(vat.description).toBe('21% (indicative) on CIF + duty (EU)');
    expect(result.totalLandedCostUsd).not.toBeNull();
  });

  it('gives GB the UK row for duty and VAT, with the same amounts as UK', () => {
    const gb = calculateLandedCost(shipment('GB'));
    const uk = calculateLandedCost(shipment('UK'));
    expect(line(gb, 'Import Duty').amount).toBe(250);
    expect(line(gb, 'VAT/GST').amount).toBe(2550);
    expect(line(uk, 'Import Duty').amount).toBe(250);
    expect(line(uk, 'VAT/GST').amount).toBe(2550);
    expect(line(gb, 'Import Duty').description).toBe(
      '2% (indicative) on CIF value (HS 8507.20, GB) (basis indicative)',
    );
  });

  it('prices DE duty from the EU row but leaves VAT unavailable, so the total is partial', () => {
    const result = calculateLandedCost(shipment('DE'));
    expect(result.dutyRatePercent).toBe(3.7);
    expect(result.taxRatePercent).toBe(0); // numeric placeholder, not a rate
    expect(line(result, 'Import Duty').amount).toBe(462.5);
    const vat = line(result, 'VAT/GST');
    expect(vat.amount).toBeNull();
    expect(vat.description).toBe('Not available for DE. Consult a customs broker.');
    expect(result.totalLandedCostUsd).toBeNull();
    expect(Number.isFinite(result.estimatedSubtotalUsd)).toBe(true);
    expect(result.notEstimated).toEqual(['VAT/GST']);
  });

  it('leaves both CA amounts unavailable and the total null', () => {
    const result = calculateLandedCost(shipment('CA'));
    const missing = 'Not available for CA. Consult a customs broker.';
    for (const component of ['Import Duty', 'VAT/GST']) {
      const item = line(result, component);
      expect(item.amount).toBeNull();
      expect(item.description).toBe(missing);
    }
    expect(result.totalLandedCostUsd).toBeNull();
    expect(result.estimatedSubtotalUsd).toBe(13600);
  });

  it('charges JP a real 0% duty and a complete total', () => {
    const result = calculateLandedCost(shipment('JP'));
    expect(line(result, 'Import Duty').amount).toBe(0);
    expect(result.dutyRatePercent).toBe(0);
    expect(line(result, 'VAT/GST').amount).toBe(1250);
    expect(result.totalLandedCostUsd).not.toBeNull();
  });
});
