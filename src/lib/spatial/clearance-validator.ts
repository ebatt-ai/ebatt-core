/**
 * Clearance validation engine for IEEE 484 and NEC Article 480 compliance.
 * Checks battery rack placements against clearance requirements.
 * Pure calculation — no D1, no KV, no external dependencies.
 */
import type {
  IEEE484ValidationResult,
  NEC480ValidationResult,
  VentilationValidationResult,
} from "../../../generated/types";
import type { ClearanceValidationInput, BatteryPlacement } from "./schemas";
import {
  DEFAULT_NEC_CONDITION, IEEE_484, NEC_480, NEC_110_26_A1, ROOM_CLEARANCES,
  getNec480WorkingSpace, isAboveNecWorkingSpaceScope, type NecCondition,
} from "./constants";
import {
  CLEARANCE_EPSILON, checkTierStack, computeGlobalMinFrontClearance, computeGlobalMinSideClearance,
  computeInterRackGaps, computeOverhead, computeWallClearances, formTierStacks, gapMm, makeViolation,
  r1, r3, sortedDirections,
} from "./clearance-geometry";

// EBATT-811 Sprint 2 (A5): the pure geometry lives in clearance-geometry.ts; keep-out.ts and any
// existing reader keep resolving these names through this module's public surface.
export { computeWallClearances, sortedDirections } from "./clearance-geometry";
export type { Direction, WallClearances } from "./clearance-geometry";

/** Per-placement clearance violation detail. */
export interface ClearanceViolation {
  type: "working_space" | "maintenance_access" | "ventilation" | "overhead" | "aisle_width" | "side_clearance"; // EBATT-614
  standard: "IEEE-484" | "NEC-480" | "design-judgement"; // EBATT-614: wall-mount-rules.ts side clearance
  placementIndex: number;
  placementLabel: string;
  requiredClearance: number;
  actualClearance: number;
  direction: "north" | "south" | "east" | "west" | "overhead" | "between_racks" | "between_tiers";
  suggestion: string;
}

/** Combined clearance validation result. */
export interface ClearanceValidationResult {
  ieee484: IEEE484ValidationResult;
  nec480: NEC480ValidationResult;
  ventilation: VentilationValidationResult;
  violations: ClearanceViolation[];
}

/**
 * Validate battery rack placements against IEEE 484 and NEC 480 clearance requirements.
 */
export function validateClearances(input: ClearanceValidationInput): ClearanceValidationResult {
  const violations: ClearanceViolation[] = [];
  const ieee484Affected = new Set<number>();
  const nec480Affected = new Set<number>();

  const { room, placements, systemVoltage } = input;
  const condition = input.condition ?? DEFAULT_NEC_CONDITION;
  const necWorkingSpace = getNec480WorkingSpace(systemVoltage, condition);

  if (!placements.some((p) => p.tierIndex != null)) {
    // Untiered fast path — pre-EBATT-299 behavior, byte-identical output.
    for (let i = 0; i < placements.length; i++) {
      checkPlacementIEEE484(placements, i, room.length, room.width, violations, ieee484Affected);
      checkPlacementNEC480(placements, i, room.length, room.width, necWorkingSpace, systemVoltage, condition, violations, nec480Affected);
    }
  } else {
    // Tiered input: wall/inter-rack checks run over a representative set —
    // all untiered placements plus the LOWEST member of each stack. Stacked
    // tiers share x/y, so per-tier repetition would duplicate wall violations
    // and see stack-mates as zero-distance neighbors. Violations, affected
    // sets and default labels carry ORIGINAL placement indices.
    const stacks = formTierStacks(placements);
    const lowestMembers = new Set(stacks.map((s) => s[0]));
    const representatives: BatteryPlacement[] = [];
    const originalIndices: number[] = [];
    for (let i = 0; i < placements.length; i++) {
      if (placements[i].tierIndex == null || lowestMembers.has(i)) {
        representatives.push(placements[i]);
        originalIndices.push(i);
      }
    }
    for (let i = 0; i < representatives.length; i++) {
      checkPlacementIEEE484(representatives, i, room.length, room.width, violations, ieee484Affected, originalIndices[i]);
      checkPlacementNEC480(representatives, i, room.length, room.width, necWorkingSpace, systemVoltage, condition, violations, nec480Affected, originalIndices[i]);
    }
    for (const stack of stacks) {
      checkTierStack(placements, stack, room.height, violations);
    }
  }

  const ieee484 = buildIEEE484Result(placements, room, ieee484Affected);
  const nec480 = buildNEC480Result(placements, room, necWorkingSpace, systemVoltage, condition, nec480Affected);
  const ventilation = buildVentilationResult(placements, room);

  return { ieee484, nec480, ventilation, violations };
}

/** Check a single placement against IEEE 484 requirements.
 *  `origIndex` attributes violations/labels when `placements` is a
 *  representative subset (tiered path); defaults to `index` for the
 *  untiered path, where the two are the same. */
function checkPlacementIEEE484(
  placements: BatteryPlacement[],
  index: number,
  roomLength: number,
  roomWidth: number,
  violations: ClearanceViolation[],
  affected: Set<number>,
  origIndex: number = index,
): void {
  const p = placements[index];
  const label = p.label ?? `Rack ${origIndex + 1}`;
  const wc = computeWallClearances(p, roomLength, roomWidth);
  const sorted = sortedDirections(wc);

  // Working space: largest clearance direction treated as front
  if (sorted[0].clearance < IEEE_484.WORKING_SPACE) {
    affected.add(origIndex);
    violations.push(makeViolation("working_space", "IEEE-484", origIndex, label,
      IEEE_484.WORKING_SPACE, sorted[0].clearance, sorted[0].dir,
      `Move ${label} at least ${gapMm(IEEE_484.WORKING_SPACE, sorted[0].clearance)}mm from ${sorted[0].dir} wall`));
  }

  // Maintenance access: other 3 directions
  for (let j = 1; j < sorted.length; j++) {
    if (sorted[j].clearance < IEEE_484.MAINTENANCE_ACCESS) {
      affected.add(origIndex);
      violations.push(makeViolation("maintenance_access", "IEEE-484", origIndex, label,
        IEEE_484.MAINTENANCE_ACCESS, sorted[j].clearance, sorted[j].dir,
        `Move ${label} at least ${gapMm(IEEE_484.MAINTENANCE_ACCESS, sorted[j].clearance)}mm from ${sorted[j].dir} wall`));
    }
  }

  // Aisle width: inter-rack clearance
  // IEEE 484 distinguishes same-row gaps (maintenance access 610mm) from
  // cross-row aisles (walking aisle 914mm). Racks in the same row/column
  // share a coordinate and need only side maintenance access.
  if (placements.length > 1) {
    const { sameRow, crossRow } = computeInterRackGaps(placements, index);
    if (sameRow < IEEE_484.MAINTENANCE_ACCESS - CLEARANCE_EPSILON) {
      affected.add(origIndex);
      violations.push(makeViolation("maintenance_access", "IEEE-484", origIndex, label,
        IEEE_484.MAINTENANCE_ACCESS, sameRow, "between_racks",
        `Increase spacing between ${label} and adjacent racks in the same row to at least ${(IEEE_484.MAINTENANCE_ACCESS * 1000).toFixed(0)}mm`));
    }
    if (crossRow < IEEE_484.AISLE_WIDTH - CLEARANCE_EPSILON) {
      affected.add(origIndex);
      violations.push(makeViolation("aisle_width", "IEEE-484", origIndex, label,
        IEEE_484.AISLE_WIDTH, crossRow, "between_racks",
        `Increase aisle spacing between ${label} and racks in adjacent rows to at least ${(IEEE_484.AISLE_WIDTH * 1000).toFixed(0)}mm`));
    }
  }
}

/** Check a single placement against NEC 480 requirements.
 *  `origIndex`: see checkPlacementIEEE484. */
function checkPlacementNEC480(
  placements: BatteryPlacement[],
  index: number,
  roomLength: number,
  roomWidth: number,
  necWorkingSpace: number | null,
  systemVoltage: number,
  condition: NecCondition,
  violations: ClearanceViolation[],
  affected: Set<number>,
  origIndex: number = index,
): void {
  // Above 1000 V the lookup is null: no NEC-480 depth check runs (A2). A null means the depth is
  // not modelled, not that there is no requirement.
  if (necWorkingSpace == null) return;
  const p = placements[index];
  const label = p.label ?? `Rack ${origIndex + 1}`;
  const wc = computeWallClearances(p, roomLength, roomWidth);
  const sorted = sortedDirections(wc);

  if (sorted[0].clearance < necWorkingSpace) {
    affected.add(origIndex);
    violations.push(makeViolation("working_space", "NEC-480", origIndex, label,
      necWorkingSpace, sorted[0].clearance, sorted[0].dir,
      `${systemVoltage}V system requires ${(necWorkingSpace * 1000).toFixed(0)}mm working space at Condition ${condition} per NEC Table 110.26(A)(1)`));
  }
}

/** Build IEEE 484 validation result summary. */
function buildIEEE484Result(
  placements: BatteryPlacement[],
  room: ClearanceValidationInput["room"],
  affected: Set<number>,
): IEEE484ValidationResult {
  const total = placements.length;
  const compliant = total - affected.size;
  const minSpace = computeGlobalMinFrontClearance(placements, room.length, room.width);
  const overhead = computeOverhead(placements, room.height);

  return {
    isCompliant: affected.size === 0,
    requiredWorkingSpace: IEEE_484.WORKING_SPACE,
    actualMinimumSpace: r3(minSpace),
    violationCount: affected.size,
    affectedBatteries: Array.from(affected).sort((a, b) => a - b),
    compliancePercentage: r1((compliant / total) * 100),
    workingSpaceClearance: r3(minSpace),
    overheadClearance: r3(overhead),
    complianceScore: r3(compliant / total),
  };
}

/** Build NEC 480 validation result summary.
 *  Above 1000 V `necWorkingSpace` is null (A2): no NEC depth is reported, the result is not
 *  compliant, and the percentage/score are 0 so "not assessed" cannot read as "100% compliant". */
function buildNEC480Result(
  placements: BatteryPlacement[],
  room: ClearanceValidationInput["room"],
  necWorkingSpace: number | null,
  systemVoltage: number,
  condition: NecCondition,
  affected: Set<number>,
): NEC480ValidationResult {
  const total = placements.length;
  const compliant = total - affected.size;
  const minSpace = computeGlobalMinFrontClearance(placements, room.length, room.width);
  const minSide = computeGlobalMinSideClearance(placements, room.length, room.width);
  const inScope = necWorkingSpace != null;

  const result: NEC480ValidationResult = {
    isCompliant: inScope && affected.size === 0,
    actualMinimumAccess: r3(minSpace),
    violationCount: inScope ? affected.size : 0,
    affectedBatteries: inScope ? Array.from(affected).sort((a, b) => a - b) : [],
    compliancePercentage: inScope ? r1((compliant / total) * 100) : 0,
    maintenanceAccess: r3(minSide),
    cellSpacing: r3(NEC_480.VENTILATION_CLEARANCE),
    complianceScore: inScope ? r3(compliant / total) : 0,
    condition,
    voltageBasisNote: voltageBasisNote(systemVoltage, condition),
    aboveWorkingSpaceScope: !inScope,
  };
  if (necWorkingSpace != null) result.requiredMaintenanceAccess = necWorkingSpace;
  return result;
}

/** OD-7 basis text (A2-exact). Above 1000 V it also names the layout placeholder spacing, so no
 *  reader confuses that spacing with an NEC requirement. */
function voltageBasisNote(systemVoltage: number, condition: NecCondition): string {
  const base = `Nominal system voltage ${systemVoltage} V is used as the voltage to ground; `
    + `NEC 2023 Table 110.26(A)(1), Condition ${condition}.`;
  if (!isAboveNecWorkingSpaceScope(systemVoltage)) return base;
  const placeholder = NEC_110_26_A1.BAND_601_1000[condition];
  return `${base} Above 1000 V the NEC working space (NEC 110.34(A)) is not modelled; no NEC depth `
    + `is given. The layout keeps ${placeholder} m (the 601–1000 V value) as placeholder spacing, `
    + `not as an NEC requirement.`;
}

/** Build ventilation validation result summary. */
function buildVentilationResult(
  placements: BatteryPlacement[],
  room: ClearanceValidationInput["room"],
): VentilationValidationResult {
  const overhead = computeOverhead(placements, room.height);
  const overheadOk = overhead >= ROOM_CLEARANCES.OVERHEAD;
  const ventOk = overhead >= NEC_480.VENTILATION_CLEARANCE;

  return {
    isCompliant: overheadOk && ventOk,
    requiredVentilationClearance: NEC_480.VENTILATION_CLEARANCE,
    actualVentilationSpace: r3(overhead),
    hydrogenVentilationRequired: true,
    thermalManagementAdequate: ventOk,
    compliancePercentage: overheadOk ? 100 : r1((overhead / ROOM_CLEARANCES.OVERHEAD) * 100),
    isAdequate: overheadOk && ventOk,
    clearanceSpace: r3(overhead),
  };
}

