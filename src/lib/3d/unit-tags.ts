/**
 * EBATT-626 amendment A1 — Plan-view unit tags.
 *
 * In an equipment scene (one carrying the `equipmentRack` unit) Plan view tags
 * the separate battery units instead of printing their raw engine `rackId`:
 * BC-k for enclosed battery cabinets (ENCLUI separate enclosures and EBATT-606
 * overflow cabinets, `kind "cabinet"`) and BR-k for open battery racks
 * (`kind "openRack"`), numbered in scene order (= the engine's rackIndex order;
 * `rackId` is never parsed). The equipment unit gets no tag — its EQ-1 badge
 * names it. Non-equipment scenes keep their raw `rackId`.
 *
 * Labels only: no persistence, no wire shape.
 */
import type { PositionedUnit } from "./scene-types";
import { assertNever } from "./assert-never";

/** Prefix for enclosed battery cabinets beside the equipment cabinet. */
export const BATTERY_CABINET_TAG_PREFIX = "BC-";
/** Prefix for open battery racks beside the equipment cabinet. */
export const BATTERY_RACK_TAG_PREFIX = "BR-";

/** True when the scene carries the equipment cabinet (equipment mode). */
export function isEquipmentScene(units: readonly PositionedUnit[]): boolean {
  return units.some((u) => u.kind === "equipmentRack");
}

/**
 * Plan-view label per unit, aligned by index with `units`. `null` means the
 * unit is drawn without a tag. BC and BR are counted independently.
 */
export function planUnitTags(units: readonly PositionedUnit[]): (string | null)[] {
  if (!isEquipmentScene(units)) return units.map((u) => u.rackId);
  let bc = 0;
  let br = 0;
  return units.map((u): string | null => {
    switch (u.kind) {
      case "equipmentRack":
        return null;
      case "cabinet":
        return `${BATTERY_CABINET_TAG_PREFIX}${++bc}`;
      case "openRack":
        return `${BATTERY_RACK_TAG_PREFIX}${++br}`;
      case "chargerCabinet":
      case "dcEnclosure":
        // Not appended to an equipment scene today; never a raw rackId there.
        return null;
      default:
        return assertNever(u);
    }
  });
}
