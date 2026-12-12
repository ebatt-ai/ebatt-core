/**
 * HS Code Lookup + Import Duty / VAT-GST Rate Tables (EBATT-042 Sprint 3)
 *
 * Maps battery chemistries to Harmonized System (HS) codes and provides
 * import duty and VAT/GST rates for 11 destination countries.
 *
 * Sources:
 * - World Customs Organization HS 2022 (Chapter 85, heading 8507)
 * - General references, not cited for any figure below: WTO Tariff Download
 *   Facility, US HTS, EU TARIC, UK Trade Tariff.
 * - NZ Customs Working Tariff Document, Section XVI effective 20 October 2026,
 *   page Chapter 85/11, Normal Tariff column (accessed 2026-11-06):
 *   8507.10.09 5%, 8507.20.00 Free, 8507.30.00 Free, 8507.60.00 Free. NZ GST 15%
 *   (Goods and Services Tax Act 1985, s 8). Preferential origins (CN, AU,
 *   EU, UK and others) are Free for all four; this table ignores origin.
 * - Only NZ rates cite a tariff document (RATE_SOURCED, and NZ VAT via
 *   VAT_RATE_SOURCED). Every other country's duty rates and VAT/GST rates are
 *   indicative MFN estimates, as is the flat customs-clearance fee, and each is
 *   labelled "(indicative)" wherever shown (EBATT-812).
 *
 * Rates are MFN (Most Favored Nation) estimates as of 2026.
 * Actual rates depend on trade agreements, anti-dumping duties, and HS sub-classification.
 */

import type { LogisticsChemistry } from './types';

// ===== HS Code Mapping =====

/**
 * HS code mapping at 4-digit heading level (8507).
 * Sub-heading (.10/.20/.30/.60) determines battery type. Stationary lead-acid
 * (VRLA, VLA) is 8507.20 "other lead-acid accumulators"; 8507.10 is starter
 * batteries for piston engines and is kept in the duty table for a future
 * starter chemistry.
 */
const HS_CODE_MAP: Record<LogisticsChemistry, string> = {
  VRLA: '8507.20',
  VLA: '8507.20',
  LiFePO4: '8507.60',
  'Li-ion NMC': '8507.60',
  'Li-ion NCA': '8507.60',
  LTO: '8507.60',
  NiCd: '8507.30',
};

/** Import duty rates (%) by HS code heading and destination country. */
const IMPORT_DUTY_RATES: Record<string, Record<string, number>> = {
  '8507.10': {
    US: 3.4, EU: 2.7, UK: 2.7, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 5,
  },
  // NZ 0: Working Tariff 8507.20.00 Free (header). Every other value is the
  // 8507.10 row copied unchanged (uncited, see RATE_SOURCED).
  '8507.20': {
    US: 3.4, EU: 2.7, UK: 2.7, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0,
  },
  '8507.30': {
    US: 3.4, EU: 2.7, UK: 2.7, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0,
  },
  '8507.60': {
    US: 3.4, EU: 2.7, UK: 2.7, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0,
  },
};

/** VAT/GST rates (%) by destination country. */
const VAT_GST_RATES: Record<string, number> = {
  US: 0,
  EU: 21,
  UK: 20,
  CN: 13,
  JP: 10,
  KR: 10,
  IN: 18,
  AU: 10,
  SG: 9,
  AE: 5,
  NZ: 15,
};

/** Countries with rate data available. */
export const SUPPORTED_COUNTRIES = [
  'US', 'EU', 'UK', 'CN', 'JP', 'KR', 'IN', 'AU', 'SG', 'AE', 'NZ',
] as const;

export type SupportedCountry = typeof SUPPORTED_COUNTRIES[number];

/**
 * Whether a country's import duty rates are cited to a tariff document.
 * Only NZ is (header comment); every other country's rates are uncited
 * MFN estimates.
 */
export const RATE_SOURCED: Record<SupportedCountry, boolean> = {
  US: false, EU: false, UK: false, CN: false, JP: false,
  KR: false, IN: false, AU: false, SG: false, AE: false, NZ: true,
};

/**
 * Appended to every duty rate RATE_SOURCED does not mark as cited, every VAT/GST
 * rate VAT_RATE_SOURCED does not mark as cited, and the flat customs-clearance fee.
 */
export const INDICATIVE_LABEL = ' (indicative)';

/**
 * True only for a supported country whose duty rates are cited.
 * An unknown, unsupported or missing country is never sourced.
 */
export function isDutyRateSourced(destinationCountry: string | undefined): boolean {
  if (destinationCountry === undefined || !isSupportedCountry(destinationCountry)) {
    return false;
  }
  return RATE_SOURCED[destinationCountry as SupportedCountry];
}

/**
 * Duty rate as displayed to a user: "0%" when sourced, "5% (indicative)" otherwise.
 */
export function formatDutyRate(ratePercent: number, destinationCountry: string | undefined): string {
  const label = isDutyRateSourced(destinationCountry) ? '' : INDICATIVE_LABEL;
  return `${ratePercent}%${label}`;
}

/**
 * Whether a country's VAT/GST rate is cited to a tax statute.
 * Only NZ is (header: Goods and Services Tax Act 1985, s 8, 15%); every other
 * country's rate is an uncited estimate.
 */
export const VAT_RATE_SOURCED: Record<SupportedCountry, boolean> = {
  US: false, EU: false, UK: false, CN: false, JP: false,
  KR: false, IN: false, AU: false, SG: false, AE: false, NZ: true,
};

/**
 * True only for a supported country whose VAT/GST rate is cited.
 * An unknown, unsupported or missing country is never sourced.
 */
export function isVatRateSourced(destinationCountry: string | undefined): boolean {
  if (destinationCountry === undefined || !isSupportedCountry(destinationCountry)) {
    return false;
  }
  return VAT_RATE_SOURCED[destinationCountry as SupportedCountry];
}

/**
 * VAT/GST rate as displayed to a user: "15%" when sourced, "21% (indicative)" otherwise.
 */
export function formatVatRate(ratePercent: number, destinationCountry: string | undefined): string {
  const label = isVatRateSourced(destinationCountry) ? '' : INDICATIVE_LABEL;
  return `${ratePercent}%${label}`;
}

/**
 * Look up the HS code for a battery chemistry.
 *
 * @returns HS code at 4-digit sub-heading level (e.g. '8507.20')
 */
export function getHsCode(chemistry: LogisticsChemistry): string {
  return HS_CODE_MAP[chemistry];
}

/**
 * Look up import duty rate for an HS code and destination country.
 *
 * @returns Duty rate as percentage (e.g. 3.4 for 3.4%). Returns 0 for unknown countries.
 */
export function getImportDutyRate(
  hsCode: string,
  destinationCountry: string
): number {
  const rates = IMPORT_DUTY_RATES[hsCode];
  if (!rates) return 0;
  return rates[destinationCountry] ?? 0;
}

/**
 * Look up VAT/GST rate for a destination country.
 *
 * @returns Tax rate as percentage (e.g. 21 for 21%). Returns 0 for unknown countries.
 */
export function getVatGstRate(destinationCountry: string): number {
  return VAT_GST_RATES[destinationCountry] ?? 0;
}

/**
 * Check whether a country has rate data available.
 */
export function isSupportedCountry(country: string): boolean {
  return (SUPPORTED_COUNTRIES as readonly string[]).includes(country);
}
