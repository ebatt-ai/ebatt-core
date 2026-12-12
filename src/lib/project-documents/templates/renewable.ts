/**
 * Renewable energy battery project template (EBATT-052 Sprint 3).
 * Defaults for solar/wind energy storage with cycling duty.
 */
import type { ProjectTemplateData } from './index';

export const renewableTemplate: ProjectTemplateData = {
  templateType: 'renewable',
  templateName: 'Renewable Energy Storage',
  description:
    'Pre-filled defaults for solar and wind energy storage systems. Optimised for daily cycling duty with LiFePO4 chemistry.',
  recommendedFor: 'Solar PV storage, wind farms, off-grid systems, microgrids',
  defaults: {
    projectType: 'renewable',
    systemVoltage: 48,
    backupDuration: 4,
    totalContinuousLoad: 100,
    preferredChemistry: 'LiFePO4',
    designLifeYears: 15,
    designMarginPercent: 10,
    agingFactor: 1.1,
    temperatureCompensation: false,
    ambientTemperature: 25,
    complianceStandards: ['IEC 62619', 'IEC 62485-2'],
    roomLength: 4,
    roomWidth: 3,
    roomHeight: 3,
    cyclesPerDay: 2,
    depthOfDischarge: 0.8,
    loadSummary: 'Inverter load, continuous, 5000W, 240min',
  },
  editableFields: [
    'systemVoltage', 'backupDuration', 'totalContinuousLoad', 'preferredChemistry',
    'designLifeYears', 'designMarginPercent', 'agingFactor', 'ambientTemperature',
    'roomLength', 'roomWidth', 'roomHeight', 'cyclesPerDay', 'depthOfDischarge', 'loadSummary',
  ],
};
