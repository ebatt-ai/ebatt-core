/**
 * Discharge adequacy evaluation (EBATT-423, issue #724).
 *
 * Owner doctrine `docs/prds/IEEE485-DCSC-RELATIONSHIP.md` §9.1: a battery that
 * cannot deliver the recommended current must never be recommended. That is an
 * eligibility question, not a scoring one, so it lives here as a discriminated
 * union rather than as a 0-100 number.
 *
 * Why a separate verdict instead of thresholding `calculateDischargeRateScore`:
 * that function returns 50 both for "no peak current was supplied" and for
 * "delivers exactly half the required current", and 30/40/50 for three distinct
 * no-data cases. Eligibility cannot be recovered from it.
 *
 * No IP — pure lookup and comparison.
 */
import type { DischargeRateMap } from "./schemas";

// --- Shared rate lookup (single source of truth for score AND gate) ---

/** How a discharge rate was obtained, or why it could not be. */
export type RateLookupBasis =
  | "exact"
  | "interpolated"
  | "published-lower-bound"
  | "extrapolated"
  | "no-rates"
  | "no-rates-at-voltage"
  | "duration-out-of-range";

export type RateLookup =
  | {
      rate: number;
      basis: "exact" | "interpolated" | "published-lower-bound" | "extrapolated";
      /**
       * The published duration the rate was read from. Set only for
       * `published-lower-bound`, where it differs from the requested duration.
       */
      sourceDurationMinutes?: number;
    }
  | {
      rate: null;
      basis: "no-rates" | "no-rates-at-voltage" | "duration-out-of-range";
    };

/**
 * How a non-tabulated duration is resolved between two published points.
 *
 * - `chord`: linear interpolation. A best *estimate*, used for ranking.
 * - `conservative`: the rate published at the next LONGER duration. A proven
 *   lower bound, used for the eligibility gate.
 *
 * Why they must differ: discharge current falls convexly with duration, so the
 * straight chord between two published points lies ABOVE the manufacturer's
 * curve. Measured on the production row "10 OPzV 1000" @1.75 V/cell using only
 * published points — chord(30,120) at 60 min = 1162 A against a published
 * 1118 A (+3.9%); chord(60,180) at 120 min = 863 A against 782 A (+10.4%). An
 * absolute gate that admitted on the chord would admit batteries the
 * manufacturer's own data does not reach, which is exactly what §9.1 forbids.
 * Rate falls monotonically with duration, so the rate published at the next
 * longer duration is one the battery is guaranteed to beat at a shorter one.
 */
export type RateLookupMode = "chord" | "conservative";

/** A rate resolved from a non-exact duration. Never null — the caller returns null to fail. */
type ResolvedRate = {
  rate: number;
  basis: "interpolated" | "published-lower-bound" | "extrapolated";
  sourceDurationMinutes?: number;
};

/**
 * Interpolate discharge rate from two bracketing durations.
 * Returns null if the target is more than 20% beyond the available range.
 * Reports which branch produced the value so the caller can tell a
 * manufacturer-published interpolation from an out-of-range extrapolation.
 */
function interpolateRate(
  sortedDurations: number[],
  ratesAtVoltage: Record<string, number>,
  targetDuration: number,
  mode: RateLookupMode,
): ResolvedRate | null {
  if (sortedDurations.length === 0) return null;

  // Below minimum — extrapolate only if within 20%
  if (targetDuration < sortedDurations[0]) {
    const minDuration = sortedDurations[0];
    if (targetDuration >= minDuration * 0.8) {
      return {
        rate: ratesAtVoltage[String(minDuration)],
        basis: "extrapolated",
      };
    }
    return null;
  }

  // Above maximum — extrapolate only if within 20%
  const maxDuration = sortedDurations[sortedDurations.length - 1];
  if (targetDuration > maxDuration) {
    if (targetDuration <= maxDuration * 1.2) {
      return {
        rate: ratesAtVoltage[String(maxDuration)],
        basis: "extrapolated",
      };
    }
    return null;
  }

  // Find bracketing durations
  for (let i = 0; i < sortedDurations.length - 1; i++) {
    const lo = sortedDurations[i];
    const hi = sortedDurations[i + 1];
    if (targetDuration >= lo && targetDuration <= hi) {
      const loRate = ratesAtVoltage[String(lo)];
      const hiRate = ratesAtVoltage[String(hi)];

      // Conservative: the rate published at the LONGER end of the bracket.
      // `targetDuration < hi` here (an exact hit returned earlier), and rate
      // falls with duration, so the battery delivers at least `hiRate` at
      // `targetDuration`. Unlike the chord this is a number the manufacturer
      // actually published, and it can only understate — never overstate.
      if (mode === "conservative") {
        return {
          rate: hiRate,
          basis: "published-lower-bound",
          sourceDurationMinutes: hi,
        };
      }

      const fraction = (targetDuration - lo) / (hi - lo);
      return { rate: loRate + fraction * (hiRate - loRate), basis: "interpolated" };
    }
  }

  return null;
}

/**
 * Look up the discharge rate a battery delivers at the given end voltage and
 * duration. Used by BOTH `calculateDischargeRateScore` and
 * `evaluateDischargeAdequacy` so a score and a gate can never disagree about
 * *which published points* a candidate is judged on.
 *
 * They do differ, deliberately, in how a non-tabulated duration between two
 * published points is resolved: the score takes the chord (`mode: "chord"`,
 * the default — a best estimate is the right input to a ranking term), the gate
 * takes the published lower bound (`mode: "conservative"`). See `RateLookupMode`
 * for the convexity measurement that forces the distinction. Every other
 * branch — exact hits, missing data, out-of-range extrapolation — is identical
 * in both modes, so score and gate cannot disagree about data availability.
 */
export function lookupDischargeRateA(
  dischargeRates: DischargeRateMap,
  endVoltagePerCell: number,
  durationMinutes: number,
  mode: RateLookupMode = "chord",
): RateLookup {
  const voltKey = String(endVoltagePerCell);
  const ratesAtVoltage = dischargeRates[voltKey];

  if (!ratesAtVoltage || Object.keys(ratesAtVoltage).length === 0) {
    // No data at this end voltage — distinguish "none anywhere" from
    // "some, but not at this voltage" (the score treats them differently).
    const hasAnyData = Object.keys(dischargeRates).length > 0;
    return { rate: null, basis: hasAnyData ? "no-rates-at-voltage" : "no-rates" };
  }

  const exactRate = ratesAtVoltage[String(durationMinutes)];
  if (exactRate !== undefined) {
    return { rate: exactRate, basis: "exact" };
  }

  const durations = Object.keys(ratesAtVoltage)
    .map(Number)
    .sort((a, b) => a - b);
  const interpolated = interpolateRate(
    durations,
    ratesAtVoltage,
    durationMinutes,
    mode,
  );
  if (interpolated === null) {
    return { rate: null, basis: "duration-out-of-range" };
  }
  return interpolated;
}

// --- Comparand injection (spec §10 / OPEN-1) ---

/**
 * Resolves the current a single string must deliver. Spec §10 forbids answering
 * the per-battery/per-string question by assertion, so the comparand is injected.
 * `comparandLabel` travels with the resolver so exclusion reasons describe the
 * comparand that was actually used rather than a hard-coded phrase.
 */
export interface RequiredCurrentResolver {
  (peakCurrentA: number, stringsInParallel: number): number;
  readonly comparandLabel: string;
}

/** Today's comparand (`selection-engine.ts` discharge score, pre-EBATT-423). */
export const requiredCurrentPerString: RequiredCurrentResolver = Object.assign(
  (peakCurrentA: number, stringsInParallel: number) =>
    peakCurrentA / stringsInParallel,
  { comparandLabel: "per string" } as const,
);

/** The stricter per-battery reading from §9.2. Not active — awaiting an owner ruling. */
export const requiredCurrentPerBattery: RequiredCurrentResolver = Object.assign(
  (peakCurrentA: number) => peakCurrentA,
  { comparandLabel: "per battery" } as const,
);

export const DEFAULT_REQUIRED_CURRENT_RESOLVER: RequiredCurrentResolver =
  requiredCurrentPerString;

/**
 * OPEN-2: which lookup bases count as manufacturer-published evidence of
 * adequacy. §3.2 says silence is not evidence, and discharge rate falls
 * monotonically with duration, so any value ABOVE the manufacturer's curve is
 * optimistic and cannot clear an absolute gate:
 *
 * - `exact` — a published point. Admitted.
 * - `published-lower-bound` — the point published at the next longer duration,
 *   which monotonicity guarantees the battery beats. Admitted. This is how a
 *   non-tabulated duration reaches the gate; the calculator posts one routinely
 *   (`useIEEE485CalculatorState.ts` posts `totalDurationHours * 60`), so
 *   rejecting non-tabulated durations outright would empty most result sets.
 * - `interpolated` — the chord, which lies above the curve (see
 *   `RateLookupMode`). NOT admitted, and unreachable here anyway: the gate
 *   never requests chord mode. Kept out of this list so the policy is explicit.
 * - `extrapolated` — reuses an endpoint rate beyond the published range, which
 *   overstates for a longer target. Treated as absent data.
 *
 * Awaiting an owner ruling; changing this one constant changes the policy.
 */
export const GATE_ELIGIBLE_BASES: readonly RateLookupBasis[] = [
  "exact",
  "published-lower-bound",
];

// --- The verdict ---

export type DischargeVerdict =
  | { status: "not-applicable" }
  | {
      status: "adequate";
      availableRateA: number;
      requiredCurrentA: number;
      peakCurrentA: number;
      endVoltagePerCell: number;
      basis: RateLookupBasis;
      /** Published duration `availableRateA` was read from, when not the requested one. */
      sourceDurationMinutes?: number;
      comparandLabel: string;
    }
  | {
      status: "inadequate";
      availableRateA: number;
      requiredCurrentA: number;
      peakCurrentA: number;
      endVoltagePerCell: number;
      basis: RateLookupBasis;
      /** Published duration `availableRateA` was read from, when not the requested one. */
      sourceDurationMinutes?: number;
      comparandLabel: string;
    }
  | {
      status: "no-data";
      requiredCurrentA: number;
      peakCurrentA: number;
      endVoltagePerCell: number;
      basis: RateLookupBasis;
      comparandLabel: string;
    };

/**
 * Decide whether a candidate can be shown to deliver the required current.
 *
 * Inert when no peak current requirement was supplied (D1): §9.1 forbids
 * treating a *battery's* missing published data as passing, but here it is the
 * *requirement* that is absent, so there is no adequacy claim to falsify. The
 * absence is made visible by `formatDischargeVerdict`, not hidden.
 */
export function evaluateDischargeAdequacy(
  dischargeRates: DischargeRateMap,
  endVoltagePerCell: number,
  durationMinutes: number,
  peakCurrentA: number | undefined,
  stringsInParallel: number,
  resolver: RequiredCurrentResolver = DEFAULT_REQUIRED_CURRENT_RESOLVER,
): DischargeVerdict {
  if (!peakCurrentA) {
    return { status: "not-applicable" };
  }

  const requiredCurrentA = resolver(peakCurrentA, stringsInParallel);
  const comparandLabel = resolver.comparandLabel;
  // "conservative", never the chord: an absolute gate may only admit on a rate
  // the battery is guaranteed to reach. See `RateLookupMode`.
  const lookup = lookupDischargeRateA(
    dischargeRates,
    endVoltagePerCell,
    durationMinutes,
    "conservative",
  );

  // §3.2 "silence is not evidence of adequacy" — no rate, or a rate the
  // manufacturer never published (OPEN-2), is not a guarantee.
  if (lookup.rate === null || !GATE_ELIGIBLE_BASES.includes(lookup.basis)) {
    return {
      status: "no-data",
      requiredCurrentA,
      peakCurrentA,
      endVoltagePerCell,
      basis: lookup.basis,
      comparandLabel,
    };
  }

  // Boundary is inclusive (A3): exactRate === requiredPerString is eligible.
  const status = lookup.rate >= requiredCurrentA ? "adequate" : "inadequate";
  return {
    status,
    availableRateA: lookup.rate,
    requiredCurrentA,
    peakCurrentA,
    endVoltagePerCell,
    basis: lookup.basis,
    sourceDurationMinutes: lookup.sourceDurationMinutes,
    comparandLabel,
  };
}

// EBATT-956 Sprint 1: the single formatter now lives in `selection-reasoning.ts`.
// This re-export is the compatibility surface for existing importers (three test
// files; the engine now imports it from `selection-reasoning.ts`); it stays after
// Sprint 2.
export { formatDischargeVerdict } from "./selection-reasoning";

// --- The check pair (EBATT-956 Sprint 2) ---

/** The design current one check tests, with the duration it tests it at. */
export interface DischargeCheckInput {
  currentA: number;
  durationMinutes: number;
}

/** One current check: the supplied input (null when absent) and its verdict. */
export interface DischargeCheck {
  input: DischargeCheckInput | null;
  verdict: DischargeVerdict;
}

/** The two independent checks every candidate carries. */
export interface DischargeChecks {
  peak: DischargeCheck;
  continuous: DischargeCheck;
}

/**
 * Evaluate both current checks a recommendation request can supply: the peak at
 * `peakDurationMinutes` (default 1) and the continuous current at the backup
 * duration. Each is the existing single-check primitive; a rate published at
 * one duration is never used as evidence at the other.
 */
export function evaluateDischargeChecks(
  dischargeRates: DischargeRateMap,
  endVoltagePerCell: number,
  input: {
    peakCurrentA?: number;
    peakDurationMinutes?: number;
    continuousCurrentA?: number;
    dischargeTimeMinutes: number;
  },
  stringsInParallel: number,
  resolver: RequiredCurrentResolver = DEFAULT_REQUIRED_CURRENT_RESOLVER,
): DischargeChecks {
  const peakDurationMinutes = input.peakDurationMinutes ?? 1;
  return {
    peak: {
      input:
        input.peakCurrentA === undefined
          ? null
          : { currentA: input.peakCurrentA, durationMinutes: peakDurationMinutes },
      verdict: evaluateDischargeAdequacy(
        dischargeRates,
        endVoltagePerCell,
        peakDurationMinutes,
        input.peakCurrentA,
        stringsInParallel,
        resolver,
      ),
    },
    continuous: {
      input:
        input.continuousCurrentA === undefined
          ? null
          : { currentA: input.continuousCurrentA, durationMinutes: input.dischargeTimeMinutes },
      verdict: evaluateDischargeAdequacy(
        dischargeRates,
        endVoltagePerCell,
        input.dischargeTimeMinutes,
        input.continuousCurrentA,
        stringsInParallel,
        resolver,
      ),
    },
  };
}
