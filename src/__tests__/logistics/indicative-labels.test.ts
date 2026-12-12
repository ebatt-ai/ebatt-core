/**
 * EBATT-812 — uncited VAT/GST, customs-clearance and summary-cell labels (K2.4).
 *
 * Cases 1-7 from the spec: the VAT sourcing map, its helpers, the per-country
 * VAT/GST and Import Duty label sets, the clearance label, and the two negative
 * boundaries (Terminal Handling / Hazmat Surcharge; unsupported BR).
 *
 * Every label assertion tests `INDICATIVE_LABEL` (' (indicative)'), never the
 * bare word, because NZ's cited duty line carries `(basis indicative)` (K2.2)
 * and must not read as labelled.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import {
  SUPPORTED_COUNTRIES,
  RATE_SOURCED,
  VAT_RATE_SOURCED,
  INDICATIVE_LABEL,
  isVatRateSourced,
  formatVatRate,
} from '@/lib/logistics/hs-codes';
import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import type { LandedCostBreakdown, LandedCostInput } from '@/lib/logistics/types';

function makeInput(destinationCountry: string): LandedCostInput {
  return {
    baseFreightUsd: 3000,
    cifValueUsd: 50000,
    originCountry: 'CN',
    destinationCountry,
    chemistry: 'VRLA',
    containerCount: 1,
    hazmatClass: '8',
  };
}

function describedAs(result: LandedCostBreakdown, component: string): string {
  const item = result.lineItems.find((li) => li.component === component);
  return item?.description ?? '';
}

describe('VAT_RATE_SOURCED map (EBATT-812)', () => {
  it('should mark NZ as sourced and every other supported country as unsourced', () => {
    expect(VAT_RATE_SOURCED.NZ).toBe(true);
    for (const country of SUPPORTED_COUNTRIES) {
      if (country === 'NZ') continue;
      expect(VAT_RATE_SOURCED[country]).toBe(false);
    }
  });

  it('should have exactly the same key set as SUPPORTED_COUNTRIES', () => {
    expect(Object.keys(VAT_RATE_SOURCED).sort()).toEqual([...SUPPORTED_COUNTRIES].sort());
  });
});

describe('isVatRateSourced (EBATT-812)', () => {
  it('should treat only NZ as sourced, and unknown or absent countries as unsourced', () => {
    expect(isVatRateSourced('NZ')).toBe(true);
    expect(isVatRateSourced('US')).toBe(false);
    expect(isVatRateSourced('BR')).toBe(false);
    expect(isVatRateSourced('ZZ')).toBe(false);
    expect(isVatRateSourced(undefined)).toBe(false);
  });
});

describe('formatVatRate (EBATT-812)', () => {
  it('should append the indicative label exactly when the rate is uncited', () => {
    expect(formatVatRate(15, 'NZ')).toBe('15%');
    expect(formatVatRate(0, 'US')).toBe('0% (indicative)');
    expect(formatVatRate(21, 'BR')).toBe('21% (indicative)');
    expect(formatVatRate(21, undefined)).toBe('21% (indicative)');
  });
});

describe('landed-cost line labels by country (EBATT-812)', () => {
  it('should label VAT/GST exactly when VAT_RATE_SOURCED marks the country unsourced', () => {
    for (const country of SUPPORTED_COUNTRIES) {
      const description = describedAs(calculateLandedCost(makeInput(country)), 'VAT/GST');
      if (VAT_RATE_SOURCED[country]) {
        expect(description).not.toContain(INDICATIVE_LABEL);
      } else {
        expect(description).toContain(INDICATIVE_LABEL);
      }
    }
  });

  it('should label Import Duty exactly when RATE_SOURCED marks the country unsourced', () => {
    for (const country of SUPPORTED_COUNTRIES) {
      const description = describedAs(calculateLandedCost(makeInput(country)), 'Import Duty');
      if (RATE_SOURCED[country]) {
        expect(description).not.toContain(INDICATIVE_LABEL);
      } else {
        expect(description).toContain(INDICATIVE_LABEL);
      }
    }
  });

  it('should label Customs Clearance for every country and leave Terminal Handling and Hazmat Surcharge unlabelled', () => {
    for (const country of SUPPORTED_COUNTRIES) {
      const result = calculateLandedCost(makeInput(country));
      expect(describedAs(result, 'Customs Clearance')).toBe(
        `Flat fee per shipment${INDICATIVE_LABEL}`,
      );
      expect(describedAs(result, 'Terminal Handling')).not.toContain(INDICATIVE_LABEL);
      expect(describedAs(result, 'Hazmat Surcharge')).not.toContain(INDICATIVE_LABEL);
    }
  });

  it('should keep an unsupported country honest: no rate label, but a labelled clearance fee', () => {
    const result = calculateLandedCost(makeInput('BR'));
    for (const component of ['Import Duty', 'VAT/GST']) {
      const description = describedAs(result, component);
      expect(description).toContain('not available');
      expect(description).not.toContain(INDICATIVE_LABEL);
    }
    expect(describedAs(result, 'Customs Clearance')).toContain(INDICATIVE_LABEL);
  });
});
