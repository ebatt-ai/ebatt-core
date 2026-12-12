/**
 * EBATT-465 Sprint 1 (spec §4.2) — the capacity-inversion detector and the D12(a)
 * candidate curve for the DCSC capacity rating factor, as DATA.
 *
 * WHY THE DETECTOR MEASURES duration × factor AND NOT THE FACTOR. Capacity is
 * proportional to duration × factor for a single-load fixture (engine.ts:48-60), so a
 * factor that merely falls monotonically is NOT enough: the shipped four-row step table
 * (tables.ts:77-82) is monotone non-increasing in the factor and still makes a marginally
 * LONGER discharge require LESS capacity at every band edge. ADR-017 (c.3) rules on the
 * capacity property, so that is the property scanned here.
 *
 * WHY SHIPPED_STEP_BANDS IS A FROZEN COPY. Sprint 3 replaces the live lookup with the
 * curve. The detector must still be provable RED against the shipped step behaviour after
 * that — a guard nobody has seen fail is not a guard — so the four rows are duplicated
 * here as of a53cd004 rather than imported.
 *
 * It has no `.test.` suffix, so vitest's default include does not collect it as a suite
 * (vitest.config.ts sets no `include`); precedent: dc-system-golden-deviations.ts and
 * dc-system-table1-derivation.ts. It imports nothing from src/lib — hence the plain
 * `Error` on a domain miss rather than `DcSystemEngineError`; typed-throw parity is the
 * live function's concern and is asserted on it in Sprint 3, not here.
 */

/** A point where a LONGER duty required LESS capacity — the ADR-017 (c.3) defect. */
export interface CapacityInversion {
  readonly shorterMinutes: number;
  readonly longerMinutes: number;
  readonly shorterCapacity: number;
  readonly longerCapacity: number;
}

/** Tolerance on the capacity comparison, so float noise alone never reports a defect. */
const CAPACITY_EPSILON = 1e-12;

/**
 * EBATT-465 Sprint 4, GA-10 — the grid precondition, enforced instead of assumed.
 *
 * The integer-denominator grid below is EXACT only when `1/stepMinutes` is a positive
 * integer AND `fromMinutes` lands on the resulting grid. Otherwise both `Math.round` calls
 * SNAP and nothing says so: `{fromMinutes: 0.1, stepMinutes: 0.5}` gives
 * `firstUnit = round(0.2) = 0`, so the scan silently starts at 0, not 0.1. Snapping quietly
 * is the behaviour GA-10 removes, so this THROWS rather than normalising, and names both
 * the offending value and the nearest legal one.
 *
 * The test proving it fires is dc-system-duration-curve.test.ts (GA-10 case) — a guard
 * nobody has seen red is not a guard.
 *
 * DOCUMENTED LIMITATION, deliberate: the predicate is EXACT (`Number.isInteger`), not
 * tolerance-based, so it also rejects integer steps GREATER than 1 — `stepMinutes: 2` gives
 * `1/2 = 0.5`, non-integral, and is refused. That is GA-10's literal contract
 * ("`1/stepMinutes` rounds to a positive integer") and is correct for a helper whose purpose
 * is sub-minute band-edge resolution, but a future caller wanting a coarse sweep will hit
 * it. Widen it deliberately with a ruling, not to make one red run green: a tolerance would
 * re-admit the silent snapping this exists to remove.
 *
 * A plain `Error` is correct here (see the file header): this is a test-harness precondition,
 * not a domain failure, and `DcSystemEngineError` would make this module import `server-only`.
 */
function assertExactGrid(
  fromMinutes: number,
  stepMinutes: number,
  denominator: number,
): void {
  if (
    !Number.isFinite(stepMinutes) ||
    stepMinutes <= 0 ||
    denominator <= 0 ||
    !Number.isInteger(1 / stepMinutes)
  ) {
    const nearestLegalStep = denominator > 0 ? 1 / denominator : 1;
    throw new Error(
      `capacityInversions: stepMinutes ${stepMinutes} does not divide 1 into a whole number ` +
        `of units, so the grid would snap silently. Nearest legal stepMinutes: ${nearestLegalStep}.`,
    );
  }
  if (!Number.isFinite(fromMinutes)) {
    throw new Error(`capacityInversions: fromMinutes ${fromMinutes} is not a finite number.`);
  }
  if (!Number.isInteger(fromMinutes * denominator)) {
    const nearestLegalFrom = Math.round(fromMinutes * denominator) / denominator;
    throw new Error(
      `capacityInversions: fromMinutes ${fromMinutes} does not sit on the stepMinutes ` +
        `${stepMinutes} grid, so the scan would silently start elsewhere. ` +
        `Nearest legal fromMinutes: ${nearestLegalFrom}.`,
    );
  }
}

/**
 * Scans `factorAt` over [fromMinutes, toMinutes] at `stepMinutes` and returns every point
 * where duration × factor DECREASES.
 *
 * The grid is built on an INTEGER DENOMINATOR, not as `fromMinutes + i * stepMinutes`:
 * `0.1 + 599 * 0.1` evaluates to 60.00000000000001, which is already past the 60-minute
 * band edge, so index multiplication straddles every edge one step early and reports the
 * first inversion at 59.900000000000006 → 60.00000000000001. `(firstUnit + i) / denominator`
 * yields exactly the double each decimal literal parses to (601 / 10 === 60.1).
 *
 * The grid's own precondition is checked first (GA-10, `assertExactGrid`) — the exactness
 * this comment claims is a property of the INPUTS, not of the arithmetic alone.
 */
export function capacityInversions(
  factorAt: (durationMinutes: number) => number,
  range: { fromMinutes: number; toMinutes: number; stepMinutes: number },
): CapacityInversion[] {
  const { fromMinutes, toMinutes, stepMinutes } = range;
  const denominator = Math.round(1 / stepMinutes);
  assertExactGrid(fromMinutes, stepMinutes, denominator);
  const firstUnit = Math.round(fromMinutes * denominator);
  const steps = Math.round((toMinutes - fromMinutes) / stepMinutes);

  const found: CapacityInversion[] = [];
  let prev: { minutes: number; capacity: number } | null = null;
  for (let i = 0; i <= steps; i++) {
    const minutes = (firstUnit + i) / denominator;
    const capacity = minutes * factorAt(minutes);
    if (prev !== null && capacity < prev.capacity - CAPACITY_EPSILON) {
      found.push({
        shorterMinutes: prev.minutes,
        longerMinutes: minutes,
        shorterCapacity: prev.capacity,
        longerCapacity: capacity,
      });
    }
    prev = { minutes, capacity };
  }
  return found;
}

/** The shipped four-row step table, frozen as data — mirrors tables.ts:77-82 @ a53cd004. */
export const SHIPPED_STEP_BANDS: readonly {
  maxDurationMinutes: number;
  factor: number;
}[] = [
  { maxDurationMinutes: 60, factor: 1.3 },
  { maxDurationMinutes: 120, factor: 1.25 },
  { maxDurationMinutes: 180, factor: 1.2 },
  { maxDurationMinutes: 99_999, factor: 1.1 },
];

/** Domain ceiling — the port's sentinel, kept as the input-domain bound (tables.ts:81). */
const MAX_DURATION_MINUTES = 99_999;

/** The shipped step lookup, reproduced on the frozen copy (tables.ts:154-163). */
export function shippedStepFactorAt(durationMinutes: number): number {
  const band = SHIPPED_STEP_BANDS.find((b) => durationMinutes <= b.maxDurationMinutes);
  if (band === undefined) {
    throw new Error(
      `No battery capacity rating factor found for ${durationMinutes} minutes`,
    );
  }
  return band.factor;
}

/**
 * The D12(a) candidate curve. The top anchor sits at 480 min, NOT at the 99,999 sentinel:
 * interpolating to the sentinel would make 1.1 unreachable (1440 min → 1.19874) and move
 * 306 of the 430 golden fixtures instead of 62. Sprint 3 ships the same four knots and the
 * same maths in tables.ts.
 */
export const CAPACITY_RATING_KNOTS_CANDIDATE: readonly {
  durationMinutes: number;
  factor: number;
}[] = [
  { durationMinutes: 60, factor: 1.3 },
  { durationMinutes: 120, factor: 1.25 },
  { durationMinutes: 180, factor: 1.2 },
  { durationMinutes: 480, factor: 1.1 },
];

/**
 * Piecewise-linear interpolation over CAPACITY_RATING_KNOTS_CANDIDATE, clamped to the end
 * anchors. `NaN` is guarded explicitly because every `<=`/`>=` on it is false, so a naive
 * implementation falls through both clamps and the segment loop and returns `undefined`.
 */
export function interpolatedFactorAt(durationMinutes: number): number {
  if (Number.isNaN(durationMinutes) || durationMinutes <= 0) {
    throw new Error(
      `No battery capacity rating factor found for ${durationMinutes} minutes`,
    );
  }
  if (durationMinutes > MAX_DURATION_MINUTES) {
    throw new Error(
      `No battery capacity rating factor found for ${durationMinutes} minutes`,
    );
  }

  const first = CAPACITY_RATING_KNOTS_CANDIDATE[0];
  const last = CAPACITY_RATING_KNOTS_CANDIDATE[CAPACITY_RATING_KNOTS_CANDIDATE.length - 1];
  if (durationMinutes <= first.durationMinutes) return first.factor;
  if (durationMinutes >= last.durationMinutes) return last.factor;

  for (let i = 1; i < CAPACITY_RATING_KNOTS_CANDIDATE.length; i++) {
    const lower = CAPACITY_RATING_KNOTS_CANDIDATE[i - 1];
    const upper = CAPACITY_RATING_KNOTS_CANDIDATE[i];
    if (durationMinutes === upper.durationMinutes) return upper.factor;
    if (durationMinutes < upper.durationMinutes) {
      const span = upper.durationMinutes - lower.durationMinutes;
      const position = (durationMinutes - lower.durationMinutes) / span;
      return lower.factor + position * (upper.factor - lower.factor);
    }
  }

  /* istanbul ignore next — unreachable: the >= last clamp above covers the tail. */
  return last.factor;
}
