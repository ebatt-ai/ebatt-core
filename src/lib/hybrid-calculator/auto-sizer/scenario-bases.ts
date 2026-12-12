/**
 * Scenario Bases — EBATT-944 Sprint 1
 *
 * The one place that scales a load preset, picks the budget autonomy fraction,
 * the PSH, the region and the design temperature. The auto-sizer and (from
 * Sprint 3) the CYC-1 route both read their basis from here so the two cannot
 * drift.
 */

import { getPresetById } from '../load-presets';
import { getSizeConfig } from './size-configs';
import { BUDGET_SCENARIOS, computePSH, inferRegion } from './sizing-rules';
import { estimateMonthlyTemp } from './simulation-input';
import type { AutonomyHours, BudgetPreference, QuickDesignInput } from './types';

export const SCENARIO_ORDER: readonly BudgetPreference[] = ['economy', 'balanced', 'premium'];

export interface QuickDesignScenarioBasis {
  budgetPreference: BudgetPreference;
  label: string;
  scaledSummerLoads: readonly number[];
  scaledWinterLoads: readonly number[];
  dailyLoadKWh: number;
  peakLoadKW: number;
  autonomyHours: AutonomyHours;
  autonomyFraction: number;
  /** Coldest monthly mean ambient the design already holds. */
  designTemperatureC: number;
}

export interface QuickDesignBases {
  regionId: string;
  peakSunHours: number;
  bases: readonly [QuickDesignScenarioBasis, QuickDesignScenarioBasis, QuickDesignScenarioBasis];
}

export function buildScenarioBases(input: QuickDesignInput): QuickDesignBases {
  const preset = getPresetById(input.applicationId);
  if (!preset) throw new Error(
    `Unknown application preset: "${input.applicationId}". ` +
    `Valid IDs: telecom, residential, commercial, industrial, mining-camp, ` +
    `island-resort, rural-clinic, edge-data-centre, agricultural, rural-community`,
  );
  const sizeConfig = getSizeConfig(input.applicationId, input.size);
  const scaledSummerLoads = preset.summerLoads.map((v) => v * sizeConfig.scaleFactor);
  const scaledWinterLoads = preset.winterLoads.map((v) => v * sizeConfig.scaleFactor);
  const peakLoadKW = Math.max(...scaledSummerLoads, ...scaledWinterLoads);
  const dailyLoadKWh = scaledSummerLoads.reduce((sum, v) => sum + v, 0);
  const ambient = input.solarData?.ambientTemp ?? estimateMonthlyTemp(input.location.latitude);
  const designTemperatureC = Math.min(...ambient);
  const scenarioBases = SCENARIO_ORDER.map((budgetPreference) => {
    const scenario = BUDGET_SCENARIOS[budgetPreference];
    return {
      budgetPreference,
      label: scenario.label,
      scaledSummerLoads,
      scaledWinterLoads,
      dailyLoadKWh,
      peakLoadKW,
      autonomyHours: input.autonomyHours,
      autonomyFraction: scenario.batteryAutonomyFraction,
      designTemperatureC,
    };
  });
  const bases: QuickDesignBases['bases'] = [
    scenarioBases[0],
    scenarioBases[1],
    scenarioBases[2],
  ];
  return {
    regionId: inferRegion(input.location.country),
    peakSunHours: computePSH(input.location.latitude),
    bases,
  };
}
