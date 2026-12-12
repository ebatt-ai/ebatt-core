/**
 * Per-country customs valuation basis for import duty (EBATT-809, K2.2).
 *
 * The basis decides the duty base: a CIF-basis destination charges duty on the CIF value
 * (goods + base freight + fuel surcharge + marine insurance); a FOB-basis destination charges
 * duty on the goods value alone.
 *
 * Only the United States is cited: 19 CFR 152.103(a)(1) Example 4 states that the transaction
 * value excludes C.I.F. charges, i.e. a FOB basis. Every other assignment is an uncited default
 * and carries VALUATION_BASIS_INDICATIVE_LABEL on the duty line (OD-3). Do not flip `sourced`
 * without an openable citation.
 */
import type { SupportedCountry } from './hs-codes';
import { isSupportedCountry } from './hs-codes';

export type ValuationBasis = 'CIF' | 'FOB';

export interface ValuationBasisEntry {
  basis: ValuationBasis;
  sourced: boolean;
  citation: string | null;
}

const US_CITATION =
  '19 CFR 152.103(a)(1) Example 4 (transaction value excludes C.I.F. charges), eCFR title 19, read 2026-11-24: https://www.ecfr.gov/current/title-19/chapter-I/part-152/subpart-E/section-152.103';

export const VALUATION_BASIS: Record<SupportedCountry, ValuationBasisEntry> = {
  US: { basis: 'FOB', sourced: true, citation: US_CITATION },
  EU: { basis: 'CIF', sourced: false, citation: null },
  UK: { basis: 'CIF', sourced: false, citation: null },
  CN: { basis: 'CIF', sourced: false, citation: null },
  JP: { basis: 'CIF', sourced: false, citation: null },
  KR: { basis: 'CIF', sourced: false, citation: null },
  IN: { basis: 'CIF', sourced: false, citation: null },
  AU: { basis: 'CIF', sourced: false, citation: null },
  SG: { basis: 'CIF', sourced: false, citation: null },
  AE: { basis: 'CIF', sourced: false, citation: null },
  NZ: { basis: 'CIF', sourced: false, citation: null },
};

export const VALUATION_BASIS_INDICATIVE_LABEL = ' (basis indicative)';

/** The destination's entry, or null for an unknown/unsupported country (its duty rate is already 0). */
export function getValuationBasis(country: string | undefined): ValuationBasisEntry | null {
  if (country === undefined || !isSupportedCountry(country)) return null;
  return VALUATION_BASIS[country as SupportedCountry];
}
