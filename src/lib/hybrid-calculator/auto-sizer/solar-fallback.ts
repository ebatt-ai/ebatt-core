/**
 * Solar Fallback — EBATT-109 Sprint 5 Phase 1; hemisphere-aware since EBATT-644.
 *
 * Climate-zone-based solar defaults when NASA POWER API is unavailable.
 * Uses latitude bands to select one of 5 climate zones, returning
 * monthly clearness indices and ambient temperatures.
 *
 * Every zone below is written for the NORTHERN hemisphere (index 0 = January).
 * A site with latitude < 0 gets the same zone shifted by six months, so its
 * summer falls in Dec–Feb. The tropical zone is shifted too: its clearness
 * array is a northern-tropics pattern (clearest Dec–Mar, cloudiest Jul) and the
 * southern-tropics pattern is its mirror. Latitude 0 is treated as northern,
 * matching the hemisphere rule in sizing-rules.ts.
 */

import type { QuickDesignSolarData } from './types';

interface ClimateZone {
  label: string;
  monthlyKtm: number[];
  ambientTemp: number[];
}

const CLIMATE_ZONES: Record<string, ClimateZone> = {
  tropical: {
    label: 'Tropical',
    monthlyKtm: [0.50, 0.50, 0.50, 0.48, 0.45, 0.43, 0.42, 0.44, 0.47, 0.48, 0.49, 0.50],
    ambientTemp: [27, 27, 27, 27, 26, 25, 25, 25, 26, 27, 27, 27],
  },
  arid: {
    label: 'Arid',
    monthlyKtm: [0.62, 0.63, 0.64, 0.65, 0.66, 0.67, 0.67, 0.66, 0.64, 0.63, 0.62, 0.61],
    ambientTemp: [18, 20, 24, 28, 33, 37, 39, 38, 34, 28, 23, 19],
  },
  subtropical: {
    label: 'Subtropical',
    monthlyKtm: [0.43, 0.46, 0.49, 0.52, 0.54, 0.55, 0.55, 0.54, 0.52, 0.48, 0.44, 0.42],
    ambientTemp: [13, 14, 17, 20, 22, 24, 24, 24, 22, 19, 16, 14],
  },
  temperate: {
    label: 'Temperate',
    monthlyKtm: [0.38, 0.40, 0.44, 0.47, 0.50, 0.52, 0.53, 0.50, 0.46, 0.42, 0.38, 0.36],
    ambientTemp: [2, 3, 7, 11, 15, 19, 21, 20, 16, 11, 6, 3],
  },
  subarctic: {
    label: 'Subarctic',
    monthlyKtm: [0.28, 0.32, 0.38, 0.42, 0.46, 0.48, 0.47, 0.43, 0.38, 0.33, 0.28, 0.25],
    ambientTemp: [-15, -12, -6, 1, 7, 13, 16, 14, 8, 1, -6, -12],
  },
};

/** Months between a northern season and the same season in the south. */
const SOUTHERN_HEMISPHERE_SHIFT_MONTHS = 6;

/**
 * Select climate zone from absolute latitude.
 *   0–15°  → tropical
 *  15–25°  → arid (desert belts)
 *  25–40°  → subtropical
 *  40–60°  → temperate
 *  60–90°  → subarctic
 */
function selectClimateZone(latitude: number): ClimateZone {
  const absLat = Math.abs(latitude);
  if (absLat < 15) return CLIMATE_ZONES.tropical;
  if (absLat < 25) return CLIMATE_ZONES.arid;
  if (absLat < 40) return CLIMATE_ZONES.subtropical;
  if (absLat < 60) return CLIMATE_ZONES.temperate;
  return CLIMATE_ZONES.subarctic;
}

/** Shift a northern 12-month series so its seasons fall in the southern hemisphere. */
function shiftToSouthernSeasons(months: readonly number[]): number[] {
  return [
    ...months.slice(SOUTHERN_HEMISPHERE_SHIFT_MONTHS),
    ...months.slice(0, SOUTHERN_HEMISPHERE_SHIFT_MONTHS),
  ];
}

/**
 * Get fallback solar data based on latitude when NASA POWER API is unavailable.
 * Returns zone-appropriate monthly clearness indices and ambient temperatures,
 * shifted by six months for a southern-hemisphere site (latitude < 0).
 */
export function getSolarFallback(latitude: number): QuickDesignSolarData {
  const zone = selectClimateZone(latitude);
  if (latitude < 0) {
    return {
      monthlyKtm: shiftToSouthernSeasons(zone.monthlyKtm),
      ambientTemp: shiftToSouthernSeasons(zone.ambientTemp),
    };
  }
  return {
    monthlyKtm: [...zone.monthlyKtm],
    ambientTemp: [...zone.ambientTemp],
  };
}
