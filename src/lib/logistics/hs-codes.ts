/**
 * HS Code Lookup + Import Duty / VAT-GST Rate Tables (EBATT-042 Sprint 3)
 *
 * Maps battery chemistries to Harmonized System (HS) codes and provides
 * import duty and VAT/GST rates for 11 destination countries.
 *
 * Sources:
 * - World Customs Organization HS 2022 (Chapter 85, heading 8507)
 * - NZ Customs Working Tariff Document, Section XVI effective 20 October 2026,
 *   page Chapter 85/11, Normal Tariff column (accessed 2026-11-06):
 *   8507.10.09 5%, 8507.20.00 Free, 8507.30.00 Free, 8507.60.00 Free. NZ GST 15%
 *   (Goods and Services Tax Act 1985, s 8). Preferential origins (CN, AU,
 *   EU, UK and others) are Free for all four; this table ignores origin.
 * - Duty checked 2026-12-12 against the official schedules below (all accessed
 *   2026-12-12). These are checked, not owner-verified: RATE_SOURCED stays
 *   false for every country but NZ (VAT_RATE_SOURCED likewise) pending the
 *   owner's spot-check (issue #1824 asks a person to check first). Separately,
 *   US, Indian and Chinese duty also carries extra charges this table does not
 *   model, so an unlabelled figure would mislead.
 *   Every non-NZ duty and VAT/GST line therefore keeps "(indicative)", as does
 *   the flat customs-clearance fee (EBATT-812). Every non-NZ VAT/GST rate
 *   remains an uncited estimate (this spec checked duty only).
 *   - US: USITC Harmonized Tariff Schedule, 2026 HTS Revision 24, General
 *     column, https://hts.usitc.gov — 8507.20.80 3.5 %, 8507.30.80 2.5 %,
 *     8507.60 3.4 %.
 *   - EU: Combined Nomenclature 2026, Commission Implementing Regulation (EU)
 *     2025/1926, conventional rate,
 *     http://publications.europa.eu/resource/celex/32025R1926 — 8507 20 20 /
 *     8507 20 80 3.7 %, 8507 30 20 / 8507 30 80 2.6 %, 8507 60 2.7 %.
 *   - UK: UK Trade Tariff, third country duty,
 *     https://www.trade-tariff.service.gov.uk — 8507202090 / 8507208090 2 %,
 *     8507302090 / 8507308090 0 %, 8507600090 2 % (this measure ends
 *     2026-12-31 — re-check after that date).
 *   - China: Import and Export Tariff of the PRC (2026), State Council Tariff
 *     Commission Announcement 2025 No. 12, MFN column — 10 %.
 *   - Japan: Japan Customs, Japan's Tariff Schedule as of 3 December 2026,
 *     Chapter 85 — 0 %.
 *   - South Korea: Korea Customs Service, CLIP portal, 2026 tariff table,
 *     basic rate — 8 %.
 *   - India: CBIC Customs Tariff as on 30.06.2025, Chapter 85 — 8507 20 /
 *     8507 30 15 %; 8507 60 is 20 % with a 10 % exemption for goods that
 *     include stationary storage, so this table keeps 15 % UNRESOLVED until
 *     the owner chooses.
 *   - Australia: ABF Current Working Tariff, Schedule 3, Chapter 85, updated
 *     23 September 2026 — 5 %.
 *   - Singapore: Singapore Customs, Import Procedures — only liquor, tobacco,
 *     motor vehicles and petroleum are dutiable — 0 %.
 *   - UAE: GCC Unified Customs Tariff 2022, 12-digit edition, Abu Dhabi
 *     Customs — 5 %.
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
  // NZ 0: Working Tariff 8507.20.00 Free (header). Non-NZ values checked
  // 2026-12-12 against the official schedules in the header; uncited for display
  // (RATE_SOURCED false pending the owner's spot-check).
  '8507.20': {
    US: 3.5, EU: 3.7, UK: 2, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0,
  },
  // NZ 0: Working Tariff 8507.30.00 Free (header). Non-NZ values checked
  // 2026-12-12 against the official schedules in the header; uncited for display
  // (RATE_SOURCED false pending the owner's spot-check).
  '8507.30': {
    US: 2.5, EU: 2.6, UK: 0, CN: 10, JP: 0,
    KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0,
  },
  // NZ 0: Working Tariff 8507.60.00 Free (header). Non-NZ values checked
  // 2026-12-12 against the official schedules in the header; uncited for display
  // (RATE_SOURCED false pending the owner's spot-check).
  // India 8507.60 stays 15 UNRESOLVED: MFN 20% with a 10% exemption for goods
  // that include stationary storage; the owner decides which to show.
  '8507.60': {
    US: 3.4, EU: 2.7, UK: 2, CN: 10, JP: 0,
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

/** A rate we cannot look up: shown as "not available", never as 0%. */
export const RATE_NOT_AVAILABLE = 'not available';

/**
 * EU-27 member states' ISO codes, plus the EU's own abbreviation EL for Greece.
 * HU is included: the spec's parenthetical omits it but names the EU-27.
 */
const EU_MEMBER_STATES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'EL',
  'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI',
  'ES', 'SE',
]);

/** The rate-table country a destination resolves to for duty and for VAT. */
export interface ResolvedDestination {
  /** Key into IMPORT_DUTY_RATES, or null when the destination has no duty row. */
  duty: SupportedCountry | null;
  /** Key into VAT_GST_RATES, or null when no VAT/GST rate applies (an EU member state). */
  vat: SupportedCountry | null;
}

/**
 * Resolve a destination code to the rate-table countries its lookups use.
 * Upper-cases; GB → UK; an EU member state → EU for duty (one common external
 * tariff) but no VAT (member-state rates differ); anything else → null.
 */
export function resolveDestination(code: string | undefined): ResolvedDestination {
  const upper = (code ?? '').trim().toUpperCase();
  if (upper === 'GB') return { duty: 'UK', vat: 'UK' };
  if (EU_MEMBER_STATES.has(upper)) return { duty: 'EU', vat: null };
  if (isSupportedCountry(upper)) {
    return { duty: upper as SupportedCountry, vat: upper as SupportedCountry };
  }
  return { duty: null, vat: null };
}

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
  if (destinationCountry === undefined) return false;
  const { duty } = resolveDestination(destinationCountry);
  return duty !== null && RATE_SOURCED[duty];
}

/**
 * Duty rate as displayed to a user: "0%" when sourced, "5% (indicative)" otherwise,
 * and "not available" when the destination has no duty row after resolution.
 */
export function formatDutyRate(ratePercent: number, destinationCountry: string | undefined): string {
  if (destinationCountry !== undefined && resolveDestination(destinationCountry).duty === null) {
    return RATE_NOT_AVAILABLE;
  }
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
  if (destinationCountry === undefined) return false;
  const { vat } = resolveDestination(destinationCountry);
  return vat !== null && VAT_RATE_SOURCED[vat];
}

/**
 * VAT/GST rate as displayed to a user: "15%" when sourced, "21% (indicative)" otherwise,
 * and "not available" when the destination has no VAT/GST row after resolution
 * (an EU member state: member-state rates differ).
 */
export function formatVatRate(ratePercent: number, destinationCountry: string | undefined): string {
  if (destinationCountry !== undefined && resolveDestination(destinationCountry).vat === null) {
    return RATE_NOT_AVAILABLE;
  }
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
 * @returns Duty rate as percentage (e.g. 3.4 for 3.4%). Returns `null` when the
 * destination has no rate row (or, for duty, the HS code has none). Never 0 for an
 * unknown destination — a genuine Free rate is 0.
 */
export function getImportDutyRate(
  hsCode: string,
  destinationCountry: string
): number | null {
  const { duty } = resolveDestination(destinationCountry);
  if (duty === null) return null;
  const rates = IMPORT_DUTY_RATES[hsCode];
  if (!rates) return null;
  return rates[duty] ?? null;
}

/**
 * Look up VAT/GST rate for a destination country.
 *
 * @returns Tax rate as percentage (e.g. 21 for 21%). Returns `null` when the
 * destination has no rate row (an EU member state has no single VAT rate). Never 0
 * for an unknown destination — a genuine 0 rate is 0.
 */
export function getVatGstRate(destinationCountry: string): number | null {
  const { vat } = resolveDestination(destinationCountry);
  if (vat === null) return null;
  return VAT_GST_RATES[vat] ?? null;
}

/**
 * Check whether a country has rate data available.
 */
export function isSupportedCountry(country: string): boolean {
  return (SUPPORTED_COUNTRIES as readonly string[]).includes(country);
}
