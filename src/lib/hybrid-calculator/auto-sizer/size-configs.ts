/**
 * Size Configurations — EBATT-109 Sprint 1
 *
 * Maps each of the 10 load presets to 3 size variants (small/medium/large).
 * Scale factors are applied to the base 24-hour load profile.
 */

import type { QuickDesignSize, SizeConfig } from './types';

type SizeConfigMap = Record<QuickDesignSize, SizeConfig>;

/** Size configs for all 10 application presets */
export const SIZE_CONFIGS: Record<string, SizeConfigMap> = {
  telecom: {
    small: { scaleFactor: 0.5, label: 'Small Tower', description: 'Single-carrier rural BTS' },
    medium: { scaleFactor: 1.0, label: 'Standard Tower', description: 'Multi-carrier BTS site' },
    large: { scaleFactor: 2.0, label: 'Large Tower Site', description: 'High-capacity multi-carrier' },
  },
  residential: {
    small: { scaleFactor: 0.5, label: 'Small Home', description: 'Basic lighting and appliances' },
    medium: { scaleFactor: 1.0, label: 'Average Home', description: 'Standard household with AC' },
    large: { scaleFactor: 2.5, label: 'Large Home', description: 'Large household, multiple AC units' },
  },
  commercial: {
    small: { scaleFactor: 0.4, label: 'Small Office', description: 'Small retail or office space' },
    medium: { scaleFactor: 1.0, label: 'Medium Office', description: 'Standard office or retail' },
    large: { scaleFactor: 2.0, label: 'Large Commercial', description: 'Large office or shopping centre' },
  },
  industrial: {
    small: { scaleFactor: 0.5, label: 'Small Workshop', description: 'Light manufacturing or workshop' },
    medium: { scaleFactor: 1.0, label: 'Medium Factory', description: 'Standard industrial facility' },
    large: { scaleFactor: 2.0, label: 'Large Factory', description: 'Heavy industrial plant' },
  },
  'mining-camp': {
    small: { scaleFactor: 0.5, label: 'Small Camp', description: '~25-person exploration camp' },
    medium: { scaleFactor: 1.0, label: 'Standard Camp', description: '~50-person operational camp' },
    large: { scaleFactor: 2.0, label: 'Large Camp', description: '~100-person permanent camp' },
  },
  'island-resort': {
    small: { scaleFactor: 0.5, label: 'Small Resort', description: '~10-room boutique resort' },
    medium: { scaleFactor: 1.0, label: 'Medium Resort', description: '~20-room resort' },
    large: { scaleFactor: 2.0, label: 'Large Resort', description: '~40-room resort with facilities' },
  },
  'rural-clinic': {
    small: { scaleFactor: 0.6, label: 'Health Post', description: 'Basic dispensary with vaccine fridge' },
    medium: { scaleFactor: 1.0, label: 'Health Centre', description: 'Clinic with lab and pharmacy' },
    large: { scaleFactor: 2.0, label: 'District Hospital', description: 'Small hospital with theatre' },
  },
  'edge-data-centre': {
    small: { scaleFactor: 0.5, label: 'Micro Edge', description: 'Single-rack edge node' },
    medium: { scaleFactor: 1.0, label: 'Standard Edge', description: 'Containerised edge DC' },
    large: { scaleFactor: 2.0, label: 'Large Edge', description: 'Multi-container edge facility' },
  },
  agricultural: {
    small: { scaleFactor: 0.5, label: 'Small Farm', description: 'Single pump, small irrigation' },
    medium: { scaleFactor: 1.0, label: 'Medium Farm', description: 'Multi-pump irrigation system' },
    large: { scaleFactor: 2.5, label: 'Large Farm', description: 'Commercial agriculture operation' },
  },
  'rural-community': {
    small: { scaleFactor: 0.5, label: 'Small Village', description: '~50 households' },
    medium: { scaleFactor: 1.0, label: 'Medium Village', description: '~100 households' },
    large: { scaleFactor: 2.0, label: 'Large Village', description: '~200 households with market' },
  },
};

/**
 * Get size config for a preset. Returns medium config as fallback
 * if the preset ID is unknown.
 */
export function getSizeConfig(
  applicationId: string,
  size: QuickDesignSize,
): SizeConfig {
  const presetConfigs = SIZE_CONFIGS[applicationId];
  if (!presetConfigs) {
    return { scaleFactor: 1.0, label: 'Custom', description: 'Custom application' };
  }
  return presetConfigs[size];
}
