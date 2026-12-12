/**
 * Substation battery project template (EBATT-052 Sprint 3).
 * Defaults based on IEEE 485 and common utility substation practice.
 */
import type { ProjectTemplateData } from './index';

export const substationTemplate: ProjectTemplateData = {
  templateType: 'substation',
  templateName: 'Substation Battery System',
  description:
    'Pre-filled defaults for utility substation DC systems per IEEE 485. Covers protection relays, SCADA, breaker tripping, and emergency lighting.',
  recommendedFor: 'Transmission & distribution substations (11kV-500kV)',
  defaults: {
    projectType: 'substation',
    systemVoltage: 125,
    backupDuration: 4,
    totalContinuousLoad: 50,
    preferredChemistry: 'VRLA',
    designLifeYears: 20,
    designMarginPercent: 15,
    agingFactor: 1.25,
    temperatureCompensation: true,
    ambientTemperature: 25,
    complianceStandards: ['IEEE 485', 'IEEE 484', 'IEEE 1188'],
    roomLength: 6,
    roomWidth: 4,
    roomHeight: 3,
    stationType: 'distribution',
    loadSummary: 'Protection relays, continuous, 15A, 240min; SCADA/RTU, continuous, 10A, 240min; Emergency lighting, continuous, 8A, 240min; Breaker trip coils, momentary, 150A, 1min',
  },
  editableFields: [
    'systemVoltage', 'backupDuration', 'totalContinuousLoad', 'preferredChemistry',
    'designLifeYears', 'designMarginPercent', 'agingFactor', 'ambientTemperature',
    'roomLength', 'roomWidth', 'roomHeight', 'stationType', 'loadSummary',
  ],
};
