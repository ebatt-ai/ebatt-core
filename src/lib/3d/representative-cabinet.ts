import { unitKind, type PositionedCabinet } from "./scene-types";
import { assertNever } from "./assert-never";

/**
 * True when this unit is a charger: the cabinet-mode charger slot
 * (`applyChargerRole`) or a DC charger enclosure. Exhaustive over UnitKind.
 */
export function isChargerCabinet(cabinet: PositionedCabinet): boolean {
  const kind = unitKind(cabinet);
  switch (kind) {
    case "chargerCabinet":
      return true;
    case "dcEnclosure":
      // `in` narrows to the dcEnclosure member once the union closes (Sprint 6).
      return "role" in cabinet && cabinet.role === "charger";
    case "cabinet":
    case "openRack":
    case "equipmentRack":
      return false;
    default:
      return assertNever(kind);
  }
}

/**
 * Pick the cabinet that represents the project's battery cabinet in a
 * multi-cabinet scene. Prefers the first battery-role cabinet so consumers
 * describe a battery rack rather than the charger. Falls back to the first
 * cabinet (charger-only scenes), then null for an empty scene.
 *
 * EBATT-405: this matters beyond the #224 annotation de-clutter it was written
 * for. Until Sprint 2 the charger slot was a byte-identical clone of a battery
 * cabinet, so `cabinets[0]` was a safe stand-in anywhere; `applyChargerEnvelope`
 * now gives slot 0 the vendor enclosure's real dims and an empty battery
 * layout, so every consumer that describes "the battery cabinet" must select
 * through here (BOM line items, drawings system data).
 */
export function selectRepresentativeCabinet(
  cabinets: PositionedCabinet[],
): PositionedCabinet | null {
  if (cabinets.length === 0) return null;
  return cabinets.find((c) => !isChargerCabinet(c)) ?? cabinets[0];
}

/** `selectRepresentativeCabinet`'s rackId, or null for an empty scene. */
export function selectRepresentativeCabinetId(
  cabinets: PositionedCabinet[],
): string | null {
  return selectRepresentativeCabinet(cabinets)?.rackId ?? null;
}
