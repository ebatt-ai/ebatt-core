/**
 * Parametric rack configuration engine (EBATT-298, PRD FR-202).
 * Discrete enumeration over catalog open-frame racks + composite scoring.
 * Deterministic: no randomness, no time reads, explicit total ordering.
 * NOT a solver, NOT LLM geometry (PRD Appendix B — both rejected).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { IEEE_484, NEC_480 } from "@/lib/spatial/constants";
import { SEISMIC_RANK, type RackOptimizeInput } from "../shared/rack-config-schemas";
import type {
  RackConfigCandidate,
  RackConfigResult,
  RackFrameInput,
  RackPruneReason,
} from "../shared/rack-config-types";

/**
 * Engine tuning constants. NOTE: values marked (judgement) are design
 * judgements, NOT read from a standard (MAX_DESIGN_BATTERY_COUNT precedent,
 * src/lib/spatial/constants.ts L52–59) — domain expert review recommended.
 */
export const RACK_ENGINE = {
  /** Inter-battery gap along rails, mm (judgement: connector clearance). */
  UNIT_GAP_MM: 10,
  /** Service height above which accessibility is penalized, m (judgement). */
  ERGONOMIC_SERVICE_HEIGHT_M: 1.5,
  /** Penalty ramp: score reaches 0 one metre above service height (judgement). */
  SERVICE_HEIGHT_PENALTY_RANGE_M: 1.0,
  /** Headroom margin that earns full compliance credit, m (judgement). */
  HEADROOM_COMPLIANCE_RANGE_M: 0.5,
  /** Fixed composite share for seismic suitability (judgement, §4.3 note). */
  SEISMIC_WEIGHT: 0.15,
  MAX_CANDIDATES_DEFAULT: 10,
} as const;

/** Ordinal rank for a catalog rating string; null = unrated/unknown. */
export function seismicRank(rating: string | null): number | null {
  if (rating === null) return null;
  const rank = (SEISMIC_RANK as Record<string, number | undefined>)[rating];
  return rank ?? null;
}

/** Per-frame packing math (§5 Sprint 2 formulas). Pure, exported for tests. */
export function computeRackCapacity(
  frame: RackFrameInput,
  battery: RackOptimizeInput["battery"],
): { unitsAlongLength: number; perTierCapacity: number[]; rackCapacity: number } {
  // Packing along frame width (fencepost: n units need n*w + (n-1)*gap):
  const unitsAlongLength = Math.floor(
    (frame.widthMm + RACK_ENGINE.UNIT_GAP_MM) /
      (battery.widthMm + RACK_ENGINE.UNIT_GAP_MM),
  );
  // Per-tier capacity with load derate (derate, then prune only at zero —
  // feasibility, not capacity, owns the prune; unitsAlongLength may be 0 here):
  const loadDerate = Math.floor(frame.maxLoadPerTierKg / battery.weightKg);
  const perTierCapacity = frame.tierDepthPositions.map((rows) =>
    Math.min(unitsAlongLength * rows, loadDerate),
  );
  const rackCapacity = perTierCapacity.reduce((sum, units) => sum + units, 0);
  return { unitsAlongLength, perTierCapacity, rackCapacity };
}

/**
 * First failing prune reason for a frame, or null if feasible.
 * Check order is canonical (the §5 S2 formula listing order): unit_width →
 * row_depth → tier_ventilation → tier_load → room_height → room_area →
 * seismic. "First failing reason" semantics and stats attribution depend
 * on this order — do not reorder.
 */
export function checkRackFeasibility(
  frame: RackFrameInput,
  input: RackOptimizeInput,
): RackPruneReason | null {
  const { battery, room } = input;
  const { unitsAlongLength, rackCapacity } = computeRackCapacity(frame, battery);

  // unit_width: not even one battery fits along the frame width.
  if (unitsAlongLength < 1) return "unit_width";

  // row_depth: a tier's depth-rows don't fit the frame depth.
  const rowDepthFails = frame.tierDepthPositions.some(
    (rows) =>
      rows * battery.depthMm + (rows - 1) * RACK_ENGINE.UNIT_GAP_MM >
      frame.depthMm,
  );
  if (rowDepthFails) return "row_depth";

  // tier_ventilation (NEC 480, mm).
  if (
    battery.heightMm + NEC_480.VENTILATION_CLEARANCE * 1000 >
    frame.tierSpacingMm
  ) {
    return "tier_ventilation";
  }

  // tier_load: load derate leaves zero units per tier.
  if (Math.floor(frame.maxLoadPerTierKg / battery.weightKg) === 0) {
    return "tier_load";
  }

  // room_height (conservative: assumes top tier surface at frame top; P03
  // owns the placed-layout overhead/reach rule).
  if ((frame.heightMm + battery.heightMm) / 1000 > room.heightM) {
    return "room_height";
  }

  // room_area (coarse — placement is P03/P04; this only kills absurd configs:
  // racksNeeded single-file with an IEEE 484 working-space strip in front).
  // Division safe: unit_width + tier_load checks guarantee rackCapacity ≥ 1.
  const racksNeeded = Math.ceil(battery.count / rackCapacity);
  if (
    racksNeeded *
      (frame.widthMm / 1000) *
      (frame.depthMm / 1000 + IEEE_484.WORKING_SPACE) >
    room.lengthM * room.widthM
  ) {
    return "room_area";
  }

  // seismic (only when a requirement is given): rating below requirement,
  // or unrated when one is given.
  if (input.seismicRequirement !== undefined) {
    const frameRank = seismicRank(frame.seismicRating);
    if (
      frameRank === null ||
      frameRank < SEISMIC_RANK[input.seismicRequirement]
    ) {
      return "seismic";
    }
  }

  return null;
}

/** Sprint 2 surface: enumerate + prune, unscored. */
export function enumerateFeasibleRackConfigs(
  input: RackOptimizeInput,
  frames: RackFrameInput[],
): { feasible: RackFrameInput[]; stats: RackConfigResult["stats"] } {
  const feasible: RackFrameInput[] = [];
  const pruned: Partial<Record<RackPruneReason, number>> = {};
  for (const frame of frames) {
    const reason = checkRackFeasibility(frame, input);
    if (reason === null) {
      feasible.push(frame);
    } else {
      pruned[reason] = (pruned[reason] ?? 0) + 1;
    }
  }
  return {
    feasible,
    stats: {
      framesConsidered: frames.length,
      framesFeasible: feasible.length,
      pruned,
    },
  };
}

/** Round to 3 decimals (mirrors scoring.ts round3, which is module-private). */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Round to 1 decimal — kg/m² at 0.1 resolution (display rounds to integer). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Composite weight defaults (values mirror scoring.ts SCORING_WEIGHTS). */
const RACK_WEIGHT_DEFAULTS = {
  spaceUtilization: 0.4,
  accessibility: 0.3,
  compliance: 0.3,
} as const;

/**
 * Normalize the 3-key composite weights to sum to 1 (scoring.ts
 * normalizeWeights semantics — module-private there, replicated here):
 * overlay provided keys on the defaults, sum-normalize, fall back to the
 * defaults when the overlaid sum is not positive.
 */
function normalizeRackWeights(
  weights: RackOptimizeInput["weights"],
): { spaceUtilization: number; accessibility: number; compliance: number } {
  const raw = {
    spaceUtilization:
      weights?.spaceUtilization ?? RACK_WEIGHT_DEFAULTS.spaceUtilization,
    accessibility: weights?.accessibility ?? RACK_WEIGHT_DEFAULTS.accessibility,
    compliance: weights?.compliance ?? RACK_WEIGHT_DEFAULTS.compliance,
  };
  const sum = raw.spaceUtilization + raw.accessibility + raw.compliance;
  if (sum <= 0) return { ...RACK_WEIGHT_DEFAULTS };
  return {
    spaceUtilization: raw.spaceUtilization / sum,
    accessibility: raw.accessibility / sum,
    compliance: raw.compliance / sum,
  };
}

/**
 * Sprint 3: the four axis scores + composite for one feasible frame
 * (§4.3 / §5-S3 formulas). Assumes the frame passed checkRackFeasibility:
 * under a seismic requirement, S2 pruning guarantees rank(frame) ≥
 * rank(requirement), so the with-requirement seismic axis lands in [0.8, 1].
 * Composite uses round3-rounded sub-scores (matching scoreLayout); the 3-key
 * weights share a 1 − SEISMIC_WEIGHT mass so a preset can never zero the
 * seismic axis.
 */
export function scoreRackConfig(
  frame: RackFrameInput,
  input: RackOptimizeInput,
  capacity: ReturnType<typeof computeRackCapacity>,
  racksNeeded: number,
): RackConfigCandidate["scores"] {
  const { battery, room } = input;
  // footprint: theoretical-min battery floor area over used rack area, capped
  // (racks only — working space belongs to the S2 room_area prune, not here):
  const ideal =
    battery.count * (battery.widthMm / 1000) * (battery.depthMm / 1000);
  const used = racksNeeded * (frame.widthMm / 1000) * (frame.depthMm / 1000);
  const footprint = round3(Math.min(1, ideal / used));
  // accessibility: tier-height (service reach) penalty:
  const over = Math.max(
    0,
    frame.heightMm / 1000 - RACK_ENGINE.ERGONOMIC_SERVICE_HEIGHT_M,
  );
  const accessibility = round3(
    Math.max(0, 1 - over / RACK_ENGINE.SERVICE_HEIGHT_PENALTY_RANGE_M),
  );
  // compliance: mean of two margin ratios, each capped at 1:
  const vent = Math.min(
    1,
    (frame.tierSpacingMm - battery.heightMm) /
      (NEC_480.VENTILATION_CLEARANCE * 1000),
  );
  const headroom = Math.min(
    1,
    (room.heightM - (frame.heightMm + battery.heightMm) / 1000) /
      RACK_ENGINE.HEADROOM_COMPLIANCE_RANGE_M,
  );
  const compliance = round3((vent + headroom) / 2);
  // seismic suitability: no requirement → rank-resolvable rating 1.0, else
  // 0.5 (neutral-conservative — null AND unknown strings, matching the
  // unrated semantics of checkRackFeasibility); requirement r → the §5-S3
  // margin formula min(1, 0.8 + 0.1·Δrank).
  let seismic: number;
  if (input.seismicRequirement === undefined) {
    seismic = seismicRank(frame.seismicRating) !== null ? 1 : 0.5;
  } else {
    const frameRank = seismicRank(frame.seismicRating) ?? 0; // feasible ⇒ non-null
    seismic = round3(
      Math.min(
        1,
        0.8 + 0.1 * (frameRank - SEISMIC_RANK[input.seismicRequirement]),
      ),
    );
  }
  const w = normalizeRackWeights(input.weights);
  const composite = round3(
    (1 - RACK_ENGINE.SEISMIC_WEIGHT) *
      (w.spaceUtilization * footprint +
        w.accessibility * accessibility +
        w.compliance * compliance) +
      RACK_ENGINE.SEISMIC_WEIGHT * seismic,
  );
  return { footprint, accessibility, compliance, seismic, composite };
}

/**
 * Sprint 3 public entry: enumerate → score → rank → cap. DB-free.
 * Ranking is a total order — composite desc, racksNeeded asc, frameId asc by
 * byte order (never localeCompare: locale-dependence is a determinism risk).
 * Candidate ids are assigned after sort + cap ("rack-config-1" best-first);
 * stats reflect the full enumeration even when candidates are capped.
 */
export function optimizeRackConfigurations(
  input: RackOptimizeInput,
  frames: RackFrameInput[],
): RackConfigResult {
  const { feasible, stats } = enumerateFeasibleRackConfigs(input, frames);
  const { battery } = input;
  const scored: RackConfigCandidate[] = feasible.map((frame) => {
    // Re-invokes computeRackCapacity (it already ran inside
    // checkRackFeasibility) — accepted 2× O(tiers) cost to keep the frozen
    // Sprint 2 surface untouched.
    const capacity = computeRackCapacity(frame, battery);
    const racksNeeded = Math.ceil(battery.count / capacity.rackCapacity);
    const totalCapacity = racksNeeded * capacity.rackCapacity;
    return {
      id: "", // assigned after sort + cap
      frameId: frame.id,
      frameName: frame.name,
      tierCount: frame.tierCount,
      tierSpacingMm: frame.tierSpacingMm,
      tierDepthPositions: frame.tierDepthPositions,
      unitsAlongLength: capacity.unitsAlongLength,
      perTierCapacity: capacity.perTierCapacity,
      rackCapacity: capacity.rackCapacity,
      racksNeeded,
      totalCapacity,
      unusedPositions: totalCapacity - battery.count,
      perTierLoadKg: Math.max(...capacity.perTierCapacity) * battery.weightKg,
      totalWeightKg:
        battery.count * battery.weightKg + racksNeeded * frame.frameWeightKg,
      footprint: {
        rackWidthM: frame.widthMm / 1000,
        rackDepthM: frame.depthMm / 1000,
        totalAreaM2:
          racksNeeded * (frame.widthMm / 1000) * (frame.depthMm / 1000),
      },
      // Most-loaded rack = min(rackCapacity, requested count) units + frame
      // steel over one rack footprint. Display data — NOT a scoring axis.
      floorLoadingKgM2: round1(
        (Math.min(capacity.rackCapacity, battery.count) * battery.weightKg +
          frame.frameWeightKg) /
          ((frame.widthMm / 1000) * (frame.depthMm / 1000)),
      ),
      seismicRating: frame.seismicRating,
      reviewStatus: frame.reviewStatus,
      scores: scoreRackConfig(frame, input, capacity, racksNeeded),
    };
  });
  scored.sort(
    (a, b) =>
      b.scores.composite - a.scores.composite ||
      a.racksNeeded - b.racksNeeded ||
      (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0),
  );
  const cap = input.maxCandidates ?? RACK_ENGINE.MAX_CANDIDATES_DEFAULT;
  const candidates = scored.slice(0, cap).map((candidate, i) => ({
    ...candidate,
    id: `rack-config-${i + 1}`,
  }));
  return { candidates, stats, requestedCount: battery.count };
}
