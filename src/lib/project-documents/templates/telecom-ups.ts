/**
 * Telecom / UPS battery project template (EBATT-052 Sprint 3).
 * Defaults based on common cell tower and central office practice.
 */
import type { ProjectTemplateData } from './index';

export const telecomUpsTemplate: ProjectTemplateData = {
  templateType: 'telecom_ups',
  templateName: 'Telecom / UPS Battery',
  description:
    'Pre-filled defaults for telecom sites and UPS installations. Extended backup for cell towers, central offices, and network nodes.',
  recommendedFor: 'Cell towers, central offices, network equipment rooms, small UPS',
  defaults: {
    projectType: 'telecom_ups',
    systemVoltage: 48,
    backupDuration: 8,
    totalContinuousLoad: 60,
    preferredChemistry: 'VRLA',
    designLifeYears: 10,
    designMarginPercent: 10,
    agingFactor: 1.25,
    temperatureCompensation: true,
    ambientTemperature: 30,
    complianceStandards: ['IEEE 485', 'ETSI EN 300 132-2'],
    roomLength: 3,
    roomWidth: 2,
    roomHeight: 2.5,
    siteType: 'cell_tower',
    equipmentLoad: 2500,
    loadSummary: 'Radio equipment, continuous, 2000W, 480min; Transmission gear, continuous, 500W, 480min',
  },
  editableFields: [
    'systemVoltage', 'backupDuration', 'totalContinuousLoad', 'preferredChemistry',
    'designLifeYears', 'designMarginPercent', 'agingFactor', 'ambientTemperature',
    'roomLength', 'roomWidth', 'roomHeight', 'siteType', 'equipmentLoad', 'loadSummary',
  ],
};
