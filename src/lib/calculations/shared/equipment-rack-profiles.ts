/**
 * House 19" equipment-rack profiles for the RU-slotting engine (EBATT-582; ADR-023;
 * owner decision D2 2026-09-07; values from PRD v2 §4.2). Client-safe constants,
 * promoted to catalogue rows in a later spec only if demand appears. Every number is
 * a design judgement, NOT read from a standard or datasheet: owner review at the
 * EBATT-582 Sprint 4 gate.
 */
import { RU_MM, type EquipmentRackProfile } from "./ru-slotting-types";

/** Floor cabinet plinth, mm (judgement). */
const FLOOR_PLINTH_MM = 100;
/** Wall cabinet underside above the floor, mm (judgement: mid of a 1,200–1,400 mm
 *  mounting band). Stored as plinthMm because meter ergonomics is measured from the
 *  floor. A renderer must not draw it as a solid plinth (DSC-P4). */
const WALL_MOUNT_HEIGHT_MM = 1300;
/** Roof / cable-entry allowance above the top RU, mm (judgement). */
const TOP_MM = 50;

const heightMm = (usableRu: number, plinthMm: number): number =>
  Math.round((usableRu * RU_MM + plinthMm + TOP_MM) * 10) / 10;

export const EQUIPMENT_RACK_PROFILE_IDS = ["wall-12u-600", "floor-24u-600", "floor-42u-800"] as const;

export const EQUIPMENT_RACK_PROFILES: readonly EquipmentRackProfile[] = [
  { id: "wall-12u-600", name: "19″ wall cabinet 12U", usableRu: 12, widthMm: 600, depthMm: 450,
    heightMm: heightMm(12, WALL_MOUNT_HEIGHT_MM), maxLoadKg: 60, heatBudgetW: 600,
    plinthMm: WALL_MOUNT_HEIGHT_MM, topMm: TOP_MM },
  { id: "floor-24u-600", name: "19″ floor cabinet 24U", usableRu: 24, widthMm: 600, depthMm: 500,
    heightMm: heightMm(24, FLOOR_PLINTH_MM), maxLoadKg: 300, heatBudgetW: 1500,
    plinthMm: FLOOR_PLINTH_MM, topMm: TOP_MM },
  { id: "floor-42u-800", name: "19″ floor cabinet 42U", usableRu: 42, widthMm: 600, depthMm: 700,
    heightMm: heightMm(42, FLOOR_PLINTH_MM), maxLoadKg: 600, heatBudgetW: 3000,
    plinthMm: FLOOR_PLINTH_MM, topMm: TOP_MM },
];

/** Centre of a slot above the floor, m. Shared by the meter pin (S3) and the
 *  meterErgonomics score (S4); the renderer's yM is the slot bottom. */
export function rackSlotCentreM(profile: EquipmentRackProfile, startRu: number, ruHeight: number): number {
  return profile.plinthMm / 1000 + ((startRu - 1 + ruHeight / 2) * RU_MM) / 1000;
}
