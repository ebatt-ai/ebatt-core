/**
 * Hazmat Classification Engine (EBATT-042)
 *
 * Deterministic UN number assignment for battery shipping.
 * Maps battery chemistry + packing type to:
 * - UN number (UN2794, UN2795, UN2800, UN3480, UN3481)
 * - Hazard class (8 = corrosive, 9 = miscellaneous)
 * - Packing group (I/II/III)
 * - Required labels, documents, and transport restrictions
 *
 * References:
 * - UN Recommendations on Dangerous Goods (Rev. 23)
 * - IMDG Code, IATA DGR, ADR
 */
import 'server-only';

import type {
  HazmatClassification,
  HazmatInput,
  LogisticsChemistry,
  TransportMode,
} from './types';
import {
  buildHazmatClassification,
  getUnClassification,
  LITHIUM_WH_THRESHOLDS,
  REQUIRED_DOCUMENTS,
  TRANSPORT_RESTRICTIONS,
} from './constants';

/** Lithium section classification based on watt-hours. */
export type LithiumSection = 'section_I' | 'section_II';

/** Extended hazmat result including lithium-specific metadata. */
export interface HazmatResult extends HazmatClassification {
  /** For lithium chemistries: Section I or Section II classification. */
  lithiumSection?: LithiumSection;
  /** Advisory notes for the shipper. */
  advisories: string[];
}

/** Chemistries classified as lithium-ion for regulatory purposes. */
const LITHIUM_CHEMISTRIES: ReadonlySet<LogisticsChemistry> = new Set([
  'LiFePO4', 'Li-ion NMC', 'Li-ion NCA', 'LTO',
]);

/**
 * Determine lithium section based on watt-hours per cell.
 * Section II (< 100 Wh) has less restrictive packaging.
 * Section I (>= 100 Wh) requires full dangerous goods regulation.
 */
function classifyLithiumSection(wattHours?: number): LithiumSection {
  if (wattHours == null) {
    return 'section_I';
  }
  return wattHours <= LITHIUM_WH_THRESHOLDS.sectionIIMaxWh
    ? 'section_II'
    : 'section_I';
}

/** Generate advisory notes based on classification. */
function generateAdvisories(
  chemistry: LogisticsChemistry,
  lithiumSection?: LithiumSection,
  wattHours?: number
): string[] {
  const advisories: string[] = [];

  if (LITHIUM_CHEMISTRIES.has(chemistry)) {
    if (lithiumSection === 'section_II') {
      advisories.push(
        `Section II applies (${wattHours ?? '?'} Wh <= ${LITHIUM_WH_THRESHOLDS.sectionIIMaxWh} Wh threshold). Less restrictive packaging permitted.`
      );
    } else {
      advisories.push(
        'Section I applies — full dangerous goods packaging and documentation required.'
      );
    }
    if (wattHours == null) {
      advisories.push(
        'Watt-hours not provided — conservatively classified as Section I. Provide Wh rating for potential Section II eligibility.'
      );
    }
    advisories.push(
      'Ensure State of Charge (SoC) does not exceed 30% for air transport per IATA DGR.'
    );
  }

  if (chemistry === 'VLA') {
    advisories.push(
      'Flooded lead-acid batteries must be shipped upright with spill-proof packaging.'
    );
  }

  if (chemistry === 'VRLA') {
    advisories.push(
      'Non-spillable classification requires manufacturer certification per SP238.'
    );
  }

  if (chemistry === 'NiCd') {
    advisories.push(
      'Alkali electrolyte — incompatible with acids. Segregation required per IMDG 7.2.6.'
    );
  }

  return advisories;
}

/**
 * Classify a battery for hazardous materials shipping.
 *
 * @param input - Chemistry, packing type, and optional watt-hours
 * @returns Full hazmat classification with advisories
 * @throws Error if chemistry is unknown
 */
export function classifyHazmat(input: HazmatInput): HazmatResult {
  const {
    chemistry,
    packingType = 'standalone',
    wattHours,
  } = input;

  const entry = getUnClassification(chemistry, packingType);
  if (!entry) {
    throw new Error(`Unknown chemistry for hazmat classification: ${chemistry}`);
  }

  const base = buildHazmatClassification(entry);
  const isLithium = LITHIUM_CHEMISTRIES.has(chemistry);
  const lithiumSection = isLithium
    ? classifyLithiumSection(wattHours)
    : undefined;

  const advisories = generateAdvisories(chemistry, lithiumSection, wattHours);

  return {
    ...base,
    lithiumSection,
    advisories,
  };
}

/**
 * Get required documents for a specific transport mode.
 * Convenience wrapper for route/tool usage.
 */
export function getDocumentsForMode(mode: TransportMode): string[] {
  return REQUIRED_DOCUMENTS[mode];
}

/**
 * Get transport restriction text for a hazard class and mode.
 */
export function getTransportRestriction(
  hazardClass: '8' | '9',
  mode: TransportMode
): string {
  return TRANSPORT_RESTRICTIONS[hazardClass][mode];
}
