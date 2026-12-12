/**
 * EBATT-809 — the per-country customs valuation basis table.
 *
 * The module is pure (no `server-only`), so no server-only mock is needed here.
 */
import { describe, it, expect } from 'vitest';

import { SUPPORTED_COUNTRIES, type SupportedCountry } from '@/lib/logistics/hs-codes';
import {
  VALUATION_BASIS,
  getValuationBasis,
  type ValuationBasisEntry,
} from '@/lib/logistics/valuation-basis';

describe('VALUATION_BASIS table (EBATT-809)', () => {
  it('should have exactly one entry per supported country', () => {
    expect(Object.keys(VALUATION_BASIS).sort()).toEqual([...SUPPORTED_COUNTRIES].sort());
    expect(Object.keys(VALUATION_BASIS)).toHaveLength(11);
  });

  it('should cite the US as a FOB basis', () => {
    const us = VALUATION_BASIS.US;
    expect(us.basis).toBe('FOB');
    expect(us.sourced).toBe(true);
    expect(us.citation).toContain('19 CFR 152.103');
    expect(us.citation).toContain('ecfr.gov');
  });

  it('should default every other country to an uncited CIF basis', () => {
    let compared = 0;
    for (const country of SUPPORTED_COUNTRIES) {
      if (country === 'US') continue;
      const entry: ValuationBasisEntry = VALUATION_BASIS[country as SupportedCountry];
      expect(entry.basis, country).toBe('CIF');
      expect(entry.sourced, country).toBe(false);
      expect(entry.citation, country).toBeNull();
      compared += 1;
    }
    // Non-vacuity: the loop must visit all ten non-US countries.
    expect(compared).toBe(10);
  });
});

describe('getValuationBasis (EBATT-809)', () => {
  it('should return null for a missing or unsupported country', () => {
    expect(getValuationBasis(undefined)).toBeNull();
    expect(getValuationBasis('BR')).toBeNull();
    expect(getValuationBasis('ZZ')).toBeNull();
  });

  it('should return the entry for a supported country', () => {
    expect(getValuationBasis('US')?.basis).toBe('FOB');
    expect(getValuationBasis('EU')?.basis).toBe('CIF');
  });
});
