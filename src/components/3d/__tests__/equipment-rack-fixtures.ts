/**
 * Shared equipment-rack fixtures and helpers (EBATT-597). Test-only: moved verbatim from
 * equipment-rack.test.tsx (Sprint 2) to keep that file under the 300-line cap.
 * Production code must never import this module (guard:test-imports).
 */
import { Children, isValidElement, type ReactElement } from "react";
import { equipmentRackMeshes, type EquipmentMesh } from "@/lib/3d/equipment-rack-geometry";
import { bridgeEquipmentElevationToScene, equipmentRackSceneData } from "@/lib/3d/equipment-scene-bridge";
import type { EquipmentRackSceneData, PositionedCabinet } from "@/lib/3d/scene-types";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { EquipmentRackProfile, RackElevation, RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";

// JSON widens literal unions (component_type, review_status): cast once here.
export const ROWS = fixture as unknown as PowerComponentInput[];
export const P = (id: string): EquipmentRackProfile => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id) as EquipmentRackProfile;

/** Wall: dc_distribution at RU 12 (depth null), 6-position shelf at RU 11 with 5 fitted. */
export const WALL_SLOTS: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "test-dist-gaps-1u", componentType: "dc_distribution", label: "dist", quantity: 1 },
  { startRu: 11, ruHeight: 1, componentId: "test-shelf-agnostic-1u-6pos", componentType: "subrack", label: "shelf", quantity: 1, modulesFitted: 5 },
];
/** G1-shaped slots (PRD Appendix B): meter RU 12, MCCB RU 10 (2U), sub-rack RU 9. */
export const G1_SLOTS: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "meter", quantity: 1 },
  { startRu: 10, ruHeight: 2, componentId: "generic-mccb-panel-2u-125a", componentType: "mccb_panel", label: "mccb", quantity: 1 },
  { startRu: 9, ruHeight: 1, componentId: "eltek-flatpack2-shelf-1u-4pos", componentType: "subrack", label: "fp2", quantity: 1, modulesFitted: 4 },
];

export function makeElevation(profileId: string, slots: RackSlot[], freeRu: number): RackElevation {
  return {
    id: "elevation-1", profileId, templateId: "compact-wall", slots, usedRu: 4, freeRu,
    totalWeightKg: 21.5, totalHeatW: 340, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  };
}

export const wallEl = equipmentRackSceneData(makeElevation("wall-12u-600", WALL_SLOTS, 10), P("wall-12u-600"), ROWS);
export const floorEl = equipmentRackSceneData(makeElevation("floor-24u-600", G1_SLOTS, 20), P("floor-24u-600"), ROWS);

export function equipmentUnit(profileId: string, slots: RackSlot[]): Extract<PositionedCabinet, { kind: "equipmentRack" }> {
  const candidate: LayoutCandidate = {
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  };
  const scene = bridgeEquipmentElevationToScene(
    candidate, { length: 8, width: 6, height: 3 }, makeElevation(profileId, slots, 10), P(profileId), ROWS,
    { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
  );
  const [u] = scene.cabinets;
  if (u.kind !== "equipmentRack") throw new Error(`expected equipmentRack, got ${u.kind}`);
  return u;
}

export const meshes = (el: EquipmentRackSceneData, compliant = true): EquipmentMesh[] => equipmentRackMeshes(el, { compliant });
export const byKey = (list: EquipmentMesh[], key: string): EquipmentMesh | undefined => list.find((m) => m.key === key);
export const mustKey = (list: EquipmentMesh[], key: string): EquipmentMesh => {
  const m = byKey(list, key);
  if (!m) throw new Error(`no mesh ${key}`);
  return m;
};
export const ySpan = (m: EquipmentMesh): [number, number] => [m.position[1] - m.size[1] / 2, m.position[1] + m.size[1] / 2];
export const EPS = 1e-9;

export type El = ReactElement<Record<string, unknown>>;
export const kids = (el: El): El[] => Children.toArray(el.props.children as React.ReactNode).filter(isValidElement) as El[];
