// e807-set4-rack.ts — EBATT-807
// The PRD S4-5 set-4 E-01: a floor-42u-800 rack (42 U, 2016.9 mm body, 100 mm plinth) with four contiguous
// 1U modules at RU 39–42 (U39–U42). Profile values are EQUIPMENT_RACK_PROFILES' floor-42u-800
// (src/lib/calculations/shared/equipment-rack-profiles.ts:31-33); the slot labels copy the catalogue convention
// of the sheet-acceptance equipment fixture. Relative imports only, so the §8.A probe can import it under tsx.
import type { EquipmentDrawingInputs } from '../../project-equipment-rack';

/** The occupied run of SET4_RACK: RU 39–42, the boundaries the chain must merge into one 178 mm span. */
export const SET4_RUN = { lo: 38, hi: 42, firstRu: 39, lastRu: 42 } as const;

export const SET4_RACK: EquipmentDrawingInputs = {
  profileName: 'floor-42u-800', widthMm: 600, heightMm: 2016.9, plinthMm: 100, wallMounted: false,
  usableRu: 42, freeRu: 38, reviewStatus: 'unreviewed',
  slots: [42, 41, 40, 39].map((startRu) => ({
    startRu, ruHeight: 1, componentType: 'rectifier_module' as const,
    label: `Rectifier module ${startRu}`, modelNumber: `R0000${startRu}.001`, reviewStatus: 'unreviewed' as const,
  })),
};
