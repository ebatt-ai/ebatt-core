/**
 * EBATT-686 §2.3–§2.5 / §4.4: per-match differences, the guarded price comparison and the
 * room-footprint fit. Client-safe and pure: type-only imports plus Sprint 1's shared enclosure
 * formatter (A4). No D1, no `server-only`, no clock.
 */
import type { RoomDimensions } from "@/lib/project-context/types";
import type {
  MatchDesignPick,
  MatchDifference,
  MatchPrice,
  MatchRequirement,
  PriceComparison,
} from "./match-types";
import { formatEnclosureMm } from "./match-requirement";
import type { DcSystemCandidateRow } from "./types";

const MM_PER_M = 1000;

/** §2.4: fixed order — Ah, charger A, charger enclosure, battery enclosure, publisher.
 *  Equal values are left out. The pick-side values are null when the payload has none. */
export function buildMatchDifferences(
  requirement: MatchRequirement,
  row: DcSystemCandidateRow,
  pick: MatchDesignPick | null,
): MatchDifference[] {
  const differences: MatchDifference[] = [];

  if (row.battery_capacity_amp_hours !== requirement.optimumBatteryCapacityAh) {
    differences.push({
      field: "batteryCapacityAh",
      project: requirement.optimumBatteryCapacityAh,
      match: row.battery_capacity_amp_hours,
    });
  }

  const chargerNeed = requirement.optimumChargerContinuousRatingA;
  if (chargerNeed !== null && row.charger_amps !== chargerNeed) {
    differences.push({ field: "chargerAmps", project: chargerNeed, match: row.charger_amps });
  }

  if (pick === null) return differences;

  const chargerEnclosureMm = formatEnclosureMm(
    row.charger_enclosure_height_mm,
    row.charger_enclosure_width_mm,
    row.charger_enclosure_depth_mm,
  );
  if (chargerEnclosureMm !== pick.chargerEnclosureMm) {
    differences.push({
      field: "chargerEnclosureMm",
      project: pick.chargerEnclosureMm,
      match: chargerEnclosureMm,
    });
  }
  const batteryEnclosureMm = formatEnclosureMm(
    row.battery_enclosure_height_mm,
    row.battery_enclosure_width_mm,
    row.battery_enclosure_depth_mm,
  );
  if (batteryEnclosureMm !== pick.batteryEnclosureMm) {
    differences.push({
      field: "batteryEnclosureMm",
      project: pick.batteryEnclosureMm,
      match: batteryEnclosureMm,
    });
  }
  if (row.publisher_name !== pick.publisherName) {
    differences.push({ field: "publisher", project: pick.publisherName, match: row.publisher_name });
  }
  return differences;
}

/** §2.3: a comparison only when both prices exist and the currencies are equal. */
export function comparePrices(
  pick: MatchDesignPick | null,
  price: MatchPrice | null,
): PriceComparison | null {
  if (pick?.price == null || price === null || pick.price.currency !== price.currency) return null;
  return {
    currency: price.currency,
    projectPrice: pick.price.amount,
    matchPrice: price.amount,
    lower: price.amount < pick.price.amount,
  };
}

/** A4's "non-zero enclosure" predicate: an all-zero enclosure is "No battery cabinet". */
function isEmptyEnclosure(heightMm: number, widthMm: number, depthMm: number): boolean {
  return heightMm === 0 && widthMm === 0 && depthMm === 0;
}

function fitsFootprint(wMm: number, dMm: number, lengthMm: number, widthMm: number): boolean {
  return (wMm <= lengthMm && dMm <= widthMm) || (wMm <= widthMm && dMm <= lengthMm);
}

/** §2.5: null without a usable room footprint; else every non-zero enclosure fits on its own,
 *  in either orientation, and its height fits when the room height is known. Not a layout check. */
export function enclosureFitsRoom(
  row: DcSystemCandidateRow,
  room: RoomDimensions,
): boolean | null {
  const { lengthM, widthM, heightM } = room;
  if (lengthM === null || widthM === null || lengthM <= 0 || widthM <= 0) return null;

  const lengthMm = lengthM * MM_PER_M;
  const widthMm = widthM * MM_PER_M;
  const enclosures: ReadonlyArray<readonly [number, number, number]> = [
    [row.charger_enclosure_height_mm, row.charger_enclosure_width_mm, row.charger_enclosure_depth_mm],
    [row.battery_enclosure_height_mm, row.battery_enclosure_width_mm, row.battery_enclosure_depth_mm],
  ];

  return enclosures.every(([height, width, depth]) => {
    if (isEmptyEnclosure(height, width, depth)) return true;
    if (heightM !== null && height > heightM * MM_PER_M) return false;
    return fitsFootprint(width, depth, lengthMm, widthMm);
  });
}
