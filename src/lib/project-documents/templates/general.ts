/**
 * General / conservative battery project template (EBATT-052 Sprint 3).
 * Safe defaults for projects that don't fit a specific domain.
 */
import type { ProjectTemplateData } from './index';

export const generalTemplate: ProjectTemplateData = {
  templateType: 'general',
  templateName: 'General Battery System',
  description:
    'Conservative defaults suitable for general-purpose stationary battery installations. Use as a starting point when the project type is uncertain.',
  recommendedFor: 'General industrial, commercial UPS, emergency power, mixed-use facilities',
  defaults: {
    projectType: 'general',
    systemVoltage: 125,
    backupDuration: 4,
    totalContinuousLoad: 50,
    preferredChemistry: 'VRLA',
    designLifeYears: 15,
    designMarginPercent: 15,
    agingFactor: 1.25,
    temperatureCompensation: true,
    ambientTemperature: 25,
    complianceStandards: ['IEEE 485'],
    roomLength: 5,
    roomWidth: 4,
    roomHeight: 3,
    loadSummary: 'Continuous load, continuous, 50A, 240min',
  },
  editableFields: [
    'systemVoltage', 'backupDuration', 'totalContinuousLoad', 'preferredChemistry',
    'designLifeYears', 'designMarginPercent', 'agingFactor', 'ambientTemperature',
    'roomLength', 'roomWidth', 'roomHeight', 'loadSummary',
  ],
};
