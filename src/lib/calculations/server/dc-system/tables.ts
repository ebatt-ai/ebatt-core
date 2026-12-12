/**
 * DC system sizing reference factors, ported 1:1 from the ethos
 * battery_calculator reference tables (docs/dc-systems/*.csv, data
 * vintage 2019–2020, extracted 2026-07-05).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

/** Django setting BATTERY_CALCULATOR_BATTERY_AGING_FACTOR (calculations.py
 *  L12–13); constant 1.25 across all 430 golden fixtures (verified 2026-07-08). */
export const BATTERY_AGING_FACTOR = 1.25;

/**
 * Exact-match lookup (calculations.py L42). Keys mirror DC_TEMPERATURE_DEGREES_C.
 *
 * IEEE 485-2020 Table 1 correction factors for the nine DCSC grid keys
 * (docs/references/IEEE485-SOURCES.md:83-103). EBATT-462 corrected the SIX rows at
 * or below 20 °C under ADR-017 (:132-136) + the owner's Option B ruling 2026-09-02;
 * before that only 25 °C matched the standard. 30/35 °C are HELD at 1.0 by the owner's
 * ruling of 2026-09-12 (EBATT-489) on §6.3.2 (:141-145) — NOT aligned to Table 1, whose
 * warm-side values are a LARGER credit. See the excluded-key assertion in dc-system-temperature-table.test.ts, which keeps them out of the derived set.
 *
 * FIVE of the six corrected rows RISE (the inherited port undersized). -5 °C FALLS
 * 5.11 %, on 100 of the 430 golden fixtures: 1.37 has no normative basis, and below
 * Table 1's 4.4 °C floor §6.3.2 licenses no extrapolation and defers to the battery
 * manufacturer, so the value is clamped to the floor's 1.300 (ADR-018 (k)). This is
 * the one row here that REDUCES conservatism; its disclosure — a warnings channel
 * telling the user the number is clamped and not IEEE 485 conformant — landed in
 * EBATT-462 Sprint 3 as temperatureCorrectionNoticeFor (end of this file), which
 * computeDcSystemDemand emits on the engine result's `warnings` array.
 *
 * Monotonically non-increasing, and now guarded rather than coincidental
 * (dc-system-temperature-table.test.ts). The map is also asserted equal to the
 * factors DERIVED from IEEE485-SOURCES.md at test time, so hand-editing either copy
 * fails CI.
 *
 * Superseded input: docs/dc-systems/temperature_correction_factors.csv (Django
 * extract, kept byte-immutable as dated evidence of the port — never a source, plan
 * D11(a)).
 */
export const TEMPERATURE_CORRECTION_FACTORS: ReadonlyMap<number, number> = new Map([
  [-5, 1.3], // was 1.37 — below Table 1's 4.4 °C floor → clamped to :85's 1.300; ADR-018 (k). Sprint 3 WARNS.
  [0, 1.3], // was 1.28 — below Table 1's 4.4 °C floor → clamped to :85's 1.300; ADR-018 (k). Sprint 3 WARNS.
  [5, 1.29], // was 1.19 — §6.3.2 interpolation on the °C axis, :85/:86 → 1.2892857142857144 → 2 dp
  [10, 1.19], // was 1.12 — printed row, IEEE485-SOURCES.md:87
  [15, 1.12], // was 1.03 — §6.3.2 interpolation on the °C axis, :88/:89 → 1.1185714285714285 → 2 dp
  [20, 1.056], // was 1.0 — printed row, IEEE485-SOURCES.md:93 — NOT rounded (spec §5.0-E / D7(a))
  [25, 1.0], // printed row, IEEE485-SOURCES.md:102 — unchanged, already correct
  [30, 1.0], // was 0.97 — HELD, NOT Table 1's 0.956 (:92, a LARGER credit): IEEE 485 §6.3.2 (IEEE485-SOURCES.md:141-145) calls matching the standard-temperature size "a conservative practice". Owner ruling 2026-09-12 (EBATT-489).
  [35, 1.0], // was 0.95 — HELD, NOT Table 1's 0.930 (:97, a LARGER credit): same authority as :30 above.
]);

/**
 * Duration→capacity-multiplier curve. **NO IEEE 485 BASIS — ADR-017 (c.1).**
 *
 * The (c.1) fence is UNCHANGED by this file's (c.3) rework and is restated in
 * full, because a reader arriving at a curve must meet the same prohibition a
 * reader of the step table met: §6.4.3's quantity takes three arguments and is
 * published per cell by the battery maker, and the standard prints no generic
 * table (docs/references/IEEE485-SOURCES.md:39-47). This curve is a port of
 * models.py L250-259, applied ONCE to a finished energy total rather than per
 * period. It shares that clause's NAME and none of its provenance. Do not cite
 * it to the standard, do not present it as that clause's per-cell quantity, and
 * do NOT substitute an invented manufacturer factor for it.
 *
 * PIECEWISE-LINEAR, not a step table (ADR-017 (c.3), :432-440). All four
 * factors are the ported anchors; what changed is that the factor now varies
 * continuously between them instead of jumping at each edge.
 *
 * THE TOP KNOT'S DURATION IS A RULING, NOT A MEASUREMENT. The port's fourth
 * row was `{ maxDurationMinutes: 99_999, factor: 1.1 }` — 69 days, the
 * "everything above 180" guard, not an observation at 69 days
 * (docs/dc-systems/capacity_rating_factors.csv row 4). Interpolating TO it
 * would make 1.1 unreachable (1440 min → 1.19874) and move 306 of the 430
 * golden fixtures instead of 62.
 *
 * The OWNER RULED on 2026-09-03 (plan rev 6 D12, reading (a)) that the 1.1
 * anchor sits at 480 min, held flat to the domain ceiling. There is no IEEE 485
 * basis to appeal to here — ADR-017 (c.1) settles that — so the anchor is an
 * adjudicated engineering choice and this comment is where it is recorded.
 * Grounds: 480 min carries 200 of the 430 golden fixtures, the modal long duty,
 * and is UNCHANGED by the ruling; 62 fixtures move, every one UPWARD, max
 * +7.2727 % at 240 min; and [5, 480] is already this codebase's long-duration
 * bound for the per-class discharge-rating envelope (engine-ieee485.ts:166-181,
 * EBATT-448), which states "Past 480 the envelope never applies".
 *
 * NOT AN EXPIRY — this is settled. Changing this literal reverses an owner
 * ruling and is not a refactor; it needs a new ruling, and it moves the golden
 * registry, the characterization pins and the §8.A probe with it.
 */
export const CAPACITY_RATING_KNOTS = [
  { durationMinutes: 60, factor: 1.3 },
  { durationMinutes: 120, factor: 1.25 },
  { durationMinutes: 180, factor: 1.2 },
  { durationMinutes: 480, factor: 1.1 },
] as const;

/** Domain ceiling, INDEPENDENT of the top knot: the port's sentinel, kept as the
 *  input-domain bound so `duration_out_of_range` keeps its shipped meaning and
 *  dc-system-engine.test.ts:280 (100,000 min) keeps passing. Between the top
 *  knot and this ceiling the factor is flat at the top knot's value. */
export const CAPACITY_RATING_MAX_DURATION_MINUTES = 99_999;

/**
 * Distance-banded delivery multiplier. This is now the ONLY `<=`-band site in
 * this file — the multiplier above became a piecewise-linear curve
 * (CAPACITY_RATING_KNOTS) under ADR-017 (c.3), which retires the band-selection
 * hazard THERE but not here. ADR-017 (c.2) named both sites as one copy-paste
 * family, so this reword is kept verbatim rather than dropped with its sibling.
 * `deliveryCostFactorFor` selects the smallest band
 * whose `maxDistanceKm` is >= the queried distance, written as
 * `distanceKm <= b.maxDistanceKm`, the operand-swapped form of the port's
 * `..._gte` filter (models.py:275). Total over Earth distances (max
 * great-circle ≈ 20,015 km < 50,000), so the last band is never missed.
 */
export const DELIVERY_COST_BANDS = [
  { maxDistanceKm: 250, factor: 1.05 },
  { maxDistanceKm: 500, factor: 1.1 },
  { maxDistanceKm: 750, factor: 1.15 },
  { maxDistanceKm: 1_000, factor: 1.2 },
  { maxDistanceKm: 5_000, factor: 1.25 },
  { maxDistanceKm: 10_000, factor: 1.3 },
  { maxDistanceKm: 50_000, factor: 1.35 },
] as const;

/**
 * Static indicative FX table, USD per 1 unit of currency (Decision 3a —
 * fixer.io explicitly deferred by FR-403). Covers exactly the catalog
 * currencies (systems.csv verified: USD 2,123 rows · AUD 60 rows).
 * AUD value is a judgement constant dated 2026-07 — INDICATIVE ONLY, the
 * fixer.io backlog item replaces it; owner review recommended.
 */
export const INDICATIVE_USD_PER_UNIT: Readonly<Record<string, number>> = {
  USD: 1.0,
  AUD: 0.65, // (judgement) indicative static rate, 2026-07
};

/** Typed engine failure codes: spec §4.4's four, plus distance_out_of_range
 *  (plan D2) for the deliveryCostFactorFor miss path §4.3 mandates must
 *  throw (NaN-reachable only — max Earth great-circle < the 50,000 km band). */
export type DcSystemEngineErrorCode =
  | "no_continuous_load"
  | "temperature_not_tabulated"
  | "duration_out_of_range"
  | "unsupported_currency"
  | "distance_out_of_range";

/** Declared here rather than in ./engine (plan D1) so the lookup helpers can
 *  throw it without an engine ↔ tables import cycle; ./engine re-exports it,
 *  so consumers import the §4.4 contract shape unchanged. */
export class DcSystemEngineError extends Error {
  constructor(
    public readonly code: DcSystemEngineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DcSystemEngineError";
  }
}

/** Exact-match lookup, no interpolation (calculations.py L41–45: objects.get
 *  + LookupError raise). Non-tabulated temperature → typed throw. */
export function temperatureCorrectionFactorFor(degreesC: number): number {
  const factor = TEMPERATURE_CORRECTION_FACTORS.get(degreesC);
  if (factor === undefined) {
    throw new DcSystemEngineError(
      "temperature_not_tabulated",
      `No temperature correction factor found for ${degreesC} degrees C`,
    );
  }
  return factor;
}

/**
 * Piecewise-linear interpolation over CAPACITY_RATING_KNOTS, clamped to the end
 * anchors, throwing outside the domain (ADR-017 (c.3), :432-440).
 *
 * Monotone non-increasing in the factor and monotone NON-DECREASING in
 * duration × factor — the property the ruling actually requires, guarded in
 * dc-system-duration-curve.test.ts.
 *
 * The throw is retained deliberately, and NARROWED: the shipped step lookup
 * returned 1.3 for a zero or negative duration, this throws. Both are
 * unreachable — dc-system-schemas.ts:24 closes the domain to (0, 99_999] on all
 * three entry points — so this is defence in depth exactly as the temperature
 * throw is (plan D4, EBATT-462 §5.0-B), and silently returning a factor for
 * input that can only arrive from a programming error is the worse direction.
 * The message and the `duration_out_of_range` code are the shipped ones
 * verbatim: dc-system-engine.test.ts:280 pins them.
 */
export function capacityRatingFactorFor(durationMinutes: number): number {
  const outOfRange = (): never => {
    throw new DcSystemEngineError(
      "duration_out_of_range",
      `No battery capacity rating factor found for ${durationMinutes} minutes`,
    );
  };
  // NaN fails every comparison below and would fall through both clamps and the
  // segment loop, so it is guarded FIRST and explicitly — this is the miss path
  // the port's `.find()` covered for free (calculations.py L15–20 raise parity).
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) outOfRange();
  if (durationMinutes > CAPACITY_RATING_MAX_DURATION_MINUTES) outOfRange();

  const first = CAPACITY_RATING_KNOTS[0];
  const last = CAPACITY_RATING_KNOTS[CAPACITY_RATING_KNOTS.length - 1];
  if (durationMinutes <= first.durationMinutes) return first.factor;
  // Flat from the top knot to the domain ceiling — the two are different things
  // (D12(a), ruled 2026-09-03); do NOT collapse them.
  if (durationMinutes >= last.durationMinutes) return last.factor;

  for (let i = 1; i < CAPACITY_RATING_KNOTS.length; i++) {
    const lower = CAPACITY_RATING_KNOTS[i - 1];
    const upper = CAPACITY_RATING_KNOTS[i];
    // Return the knot's own literal at a knot rather than computing it: the
    // arithmetic does land exactly on 1.25 and 1.2 today, but making that
    // STRUCTURAL is what keeps this bit-identical to interpolatedFactorAt
    // (dc-system-duration-curve.ts:138), against which the Sprint 2 duration
    // registry is already pinned, under a future knot edit.
    if (durationMinutes === upper.durationMinutes) return upper.factor;
    if (durationMinutes < upper.durationMinutes) {
      const span = upper.durationMinutes - lower.durationMinutes;
      const position = (durationMinutes - lower.durationMinutes) / span;
      return lower.factor + position * (upper.factor - lower.factor);
    }
  }

  /* istanbul ignore next — unreachable: the `>= last` clamp covers the tail. */
  return outOfRange();
}

/** First ascending band with distanceKm <= maxDistanceKm — smallest qualifying
 *  band (models.py L268–278); miss (NaN fails every <=) throws (raise parity:
 *  calculations.py L97–102). Sole caller is recommendDcSystems (engine.ts, since Sprint 4; spec §4.5). */
export function deliveryCostFactorFor(distanceKm: number): number {
  const band = DELIVERY_COST_BANDS.find((b) => distanceKm <= b.maxDistanceKm);
  if (band === undefined) {
    throw new DcSystemEngineError(
      "distance_out_of_range",
      `No delivery cost factor found for ${distanceKm} kms`,
    );
  }
  return band.factor;
}

/** Table 1's lowest row (IEEE485-SOURCES.md:85). §6.3.2 licenses interpolation
 *  only WITHIN the table's range (:107-112, property 1); below it the standard
 *  defers to the manufacturer, so no value here may be labelled IEEE 485
 *  conformant. Asserted against the parsed source by the drift test
 *  (dc-system-temperature-table.test.ts case 8), so it cannot drift from the
 *  standard. */
export const TEMPERATURE_TABLE_FLOOR_DEGREES_C = 4.4;

/** ADR-018 ruling (k), extended to the DCSC by the owner's Option B ruling
 *  2026-09-02: clamp and warn, naming the limit AND the deferral. Mirrors the
 *  IEEE 485 engine's disclosure shape (engine-ieee485.ts:518-522) without
 *  importing it — plan constraint 5 forbids a runtime link to A01.
 *
 *  Returns null at or above the floor. Sole caller: computeDcSystemDemand
 *  (engine.ts), which pushes a non-null result onto the result's `warnings`. */
export function temperatureCorrectionNoticeFor(degreesC: number): string | null {
  if (degreesC >= TEMPERATURE_TABLE_FLOOR_DEGREES_C) return null;
  return (
    `Battery temperature ${degreesC} °C is below ${TEMPERATURE_TABLE_FLOOR_DEGREES_C} °C, ` +
    `the lowest temperature in IEEE 485-2020 Table 1. The correction factor is clamped to ` +
    `the table's floor value and is NOT an IEEE 485 conformant value; below this limit the ` +
    `standard defers to the battery manufacturer. Consult the manufacturer for this design.`
  );
}
