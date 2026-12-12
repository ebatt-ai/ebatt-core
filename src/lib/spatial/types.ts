/**
 * Types for layout optimization engine.
 * Used by layout-optimizer.ts, scoring.ts, and the optimize API route.
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { ClearanceViolation } from "./clearance-validator";
import type { NecCondition } from "./constants";

/** Position of a single battery/rack within the room. */
export interface BatteryPosition {
  /** X coordinate from room origin (meters). */
  x: number;
  /** Y coordinate from room origin (meters). */
  y: number;
  /** Z coordinate — base elevation of this unit's tier (meters).
   *  Tier-derived: 0 for the floor tier and for floor-mounted cabinets;
   *  the P04 bridge sets tierIndex-derived elevations for open racks. */
  z: number;
  /** Unique identifier for this rack (e.g. "rack-1"). */
  rackId: string;
  /** Sequential index within the layout (0-based). */
  rackIndex: number;
  /** Row this rack belongs to (0-based). */
  rowIndex: number;
  /** Tier this unit sits on (0-based). Absent ⇒ floor tier 0. Optional:
   *  positions persisted in ProjectContext.cabinetPlacements before
   *  EBATT-299 lack the field. */
  tierIndex?: number;
}

/** Scoring breakdown for a layout candidate. */
export interface LayoutScores {
  /** Floor area used by racks / total usable area (0-1). */
  spaceUtilization: number;
  /** Min actual aisle width / required aisle width (0-1, capped). */
  accessibility: number;
  /** Fraction of placements with zero violations (0-1). */
  compliance: number;
  /** Weighted composite: 0.4*space + 0.3*accessibility + 0.3*compliance by default; enclosed-scoring.ts adds its terms. */
  composite: number;
  /** EBATT-629: share of enclosed units whose rear is within the rear gap + 1 mm of the wall. Declared requests only. */
  wallAdjacency?: number;
  /** EBATT-629: 1 − mean enclosure-to-cabinet centre distance ÷ room diagonal. Declared `enclosures` requests only. */
  proximity?: number;
}

/** A single layout option with positions, scores, and compliance status. */
export interface LayoutCandidate {
  /** Unique identifier (e.g. "layout-1"). */
  id: string;
  /** Arrangement strategy used (from room analysis). */
  arrangement: RoomAnalysis["recommendedArrangement"];
  /** Placed battery/rack positions. */
  positions: BatteryPosition[];
  /** Total number of racks placed. */
  rackCount: number;
  /** Number of batteries the user requested. */
  requestedCount: number;
  /** Number of racks per row. */
  batteriesPerRow: number;
  /** Scoring breakdown. */
  scores: LayoutScores;
  /** Effective rack width after rotation (meters). Equals batteryWidth for non-rotated, batteryDepth for rotated. */
  effectiveRackWidth: number;
  /** Effective rack depth after rotation (meters). Equals batteryDepth for non-rotated, batteryWidth for rotated. */
  effectiveRackDepth: number;
  /** Clearance violations found (empty if fully compliant). */
  violations: ClearanceViolation[];
  /** True if zero violations. */
  isValid: boolean;
  /** Indicative floor loading (kg/m²) under ONE fully loaded placed unit,
   *  or null when the request carried no unitWeightKg. NOT a scoring axis.
   *  Label framing: "indicative — structural verification by others". */
  floorLoadingKgM2?: number | null;
  /** EBATT-623: only on an `enclosures` response. The footprint (m) every unit at rackIndex ≥ 1 was placed and
   *  validated at, already in the cabinet's quarter-turn; rack-1 keeps effectiveRackWidth/Depth. */
  enclosureFootprint?: { width: number; depth: number; height: number };
}

/** Input parameters for layout optimization. */
export interface LayoutOptimizationInput {
  /** Room dimensions. */
  room: {
    length: number;
    width: number;
    height: number;
    doors?: { wall: string; offset: number; width: number }[];
    obstacles?: { x: number; y: number; width: number; depth: number }[];
  };
  /** Battery rack width in meters. */
  batteryWidth: number;
  /** Battery rack depth in meters. */
  batteryDepth: number;
  /** Battery rack height in meters. */
  batteryHeight: number;
  /** Number of batteries to place. */
  batteryCount: number;
  /** System DC voltage in volts. */
  systemVoltage: number;
  /** NEC 110.26(A)(1) working-space Condition (1, 2 or 3). Absent ⇒ 3 (DEFAULT_NEC_CONDITION). */
  condition?: NecCondition;
  /** Total weight of ONE placed unit (loaded cabinet/rack incl. batteries), kg.
   *  Omitted when the battery weight is unknown — floor loading is then null. */
  unitWeightKg?: number;
  /** Optional custom scoring weights (default: 0.4/0.3/0.3). */
  weights?: Partial<Pick<LayoutScores, "spaceUtilization" | "accessibility" | "compliance">>;
  /** EBATT-629 (C1): the battery units are enclosed front-access cabinets; absent ⇒ today's open-rack rule. */
  batteryUnits?: { kind: "enclosed" };
}

/** Result from layout optimization — ranked candidates. */
export interface LayoutOptimizationResult {
  /** Ranked layout candidates (best first). */
  candidates: LayoutCandidate[];
  /** Room analysis used for optimization. */
  roomAnalysis: RoomAnalysis;
  /** Best candidate (null if none generated). */
  bestCandidate: LayoutCandidate | null;
}
