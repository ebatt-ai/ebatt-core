/**
 * Auto-Sizer — EBATT-109 Sprint 1
 *
 * Barrel exports for the Quick Design auto-sizing engine.
 */

export { generateQuickDesignScenarios } from './auto-sizer';
export { getSizeConfig, SIZE_CONFIGS } from './size-configs';
export {
  sizePV,
  sizeGenerator,
  computePSH,
  selectVoltage,
  inferRegion,
  computeMetrics,
  BUDGET_SCENARIOS,
  NOMINAL_VOLTAGE,
  COUNTRY_REGION_MAP,
} from './sizing-rules';
export { buildSimulationInput } from './simulation-input';
export type {
  QuickDesignInput,
  QuickDesignSize,
  QuickDesignLocation,
  QuickDesignSolarData,
  QuickDesignScenario,
  QuickDesignMetrics,
  AutoSizerOutput,
  BudgetPreference,
  BudgetScenarioConfig,
  SizeConfig,
  AutonomyHours,
} from './types';
export { AUTONOMY_OPTIONS } from './types';
