/**
 * Data center battery project template (EBATT-052 Sprint 3).
 * Defaults based on TIA-942 and common data center UPS practice.
 */
import type { ProjectTemplateData } from './index';

export const dataCenterTemplate: ProjectTemplateData = {
  templateType: 'data_center',
  templateName: 'Data Center UPS Battery',
  description:
    'Pre-filled defaults for data center UPS battery systems. Sized for short-duration, high-power bridging to generator start.',
  recommendedFor: 'Data centers (Tier I-IV), server rooms, colocation facilities',
  defaults: {
    projectType: 'data_center',
    systemVoltage: 48,
    backupDuration: 0.25,
    totalContinuousLoad: 200,
    preferredChemistry: 'VRLA',
    designLifeYears: 10,
    designMarginPercent: 20,
    agingFactor: 1.25,
    temperatureCompensation: true,
    ambientTemperature: 22,
    complianceStandards: ['IEEE 485', 'TIA-942', 'NFPA 75'],
    roomLength: 8,
    roomWidth: 5,
    roomHeight: 3,
    tierLevel: 3,
    redundancy: 'N+1',
    loadSummary: 'IT load (servers), continuous, 50000W, 15min; Network equipment, continuous, 5000W, 15min; Cooling (critical), continuous, 10000W, 15min',
  },
  editableFields: [
    'systemVoltage', 'backupDuration', 'totalContinuousLoad', 'preferredChemistry',
    'designLifeYears', 'designMarginPercent', 'agingFactor', 'ambientTemperature',
    'roomLength', 'roomWidth', 'roomHeight', 'tierLevel', 'redundancy', 'loadSummary',
  ],
};
