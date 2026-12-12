/**
 * Battery selection engine (EBATT-006A).
 * Deterministic multi-criteria ranking: capacity fit, discharge rate,
 * weight efficiency. Design life is disclosed in the reasoning, not ranked
 * (ADR-0009). No IP — pure filtering and scoring.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, DischargeRateMap } from "./schemas";
import type {
  SelectionInput,
  SelectionResult,
  RankedBattery,
  Score,
  Configuration,
  ExcludedCandidate,
  VoltageFit,
  VoltageExclusion,
} from "./selection-schemas";
import type { AppliedWeights } from "./selection-schemas";
import {
  DEFAULT_WEIGHTS,
  defaultEndVoltageFor,
  MAX_PRACTICAL_STRINGS,
  PARALLEL_STRING_PENALTY,
  MAX_PARALLEL_STRINGS_HEURISTIC,
  UNKNOWN_DATA_SCORE,
  NO_DISCHARGE_DATA_SCORE,
  APPLICATION_WEIGHT_PROFILES,
  CRITICAL_DISCHARGE_RATE_SHIFT,
  NOMINAL_VOLTAGE_TOLERANCE_PERCENT,
  DEFAULT_BATTERY_VOLTAGES,
  VOLTAGE_INCOMPATIBLE,
  MAX_REPORTED_RANGES,
} from "./selection-schemas";
import type {
  DischargeChecks,
  DischargeVerdict,
  RequiredCurrentResolver,
} from "./discharge-adequacy";
import {
  lookupDischargeRateA,
  evaluateDischargeChecks,
  DEFAULT_REQUIRED_CURRENT_RESOLVER,
} from "./discharge-adequacy";
import {
  formatDischargeChecks,
  generateReasoning,
  refTempOf,
} from "./selection-reasoning";
import { assessCatalogueRateQuality } from "./catalogue-rate-quality";
import { getBatteryById } from "./queries";
import { fetchCatalogueWindow } from "./selection-catalogue-window";
import {
  capacityAtReferenceBasis,
  rateMapAtReferenceBasis,
  MAX_REFERENCE_BASIS_FACTOR,
} from "./capacity-basis";
import type { BatteryVisibility } from "./visibility";
import { getUserBatteriesForSelection } from "./user-battery-bridge";
import type { DesignLifeAssessment, DesignLifeRequirement } from "./design-life-schemas";
import type { DesignLifeVerdict } from "./design-life-constraint";
import {
  assessDesignLife,
  designLifeExclusionCause,
  designLifeTier,
  formatDesignLifeExclusion,
  formatDesignLifeReasoning,
  summariseDesignLife,
} from "./design-life-constraint";

// --- Voltage compatibility ---

/**
 * Units in series for a battery voltage on a nominal system voltage.
 *
 * THE single source of this count (ADR-0008; EBATT-500). `computeConfiguration`
 * called `Math.round(systemVoltage / batteryVoltage)` independently until this
 * spec; it now calls here, so the count that DECIDES compatibility and the count
 * REPORTED in `Configuration` cannot drift apart.
 *
 * Clamped to >= 1: the bare `Math.round` returns 0 when systemVoltage <
 * batteryVoltage / 2, which produced `cellsInSeries: 0` and `totalUnits: 0` in
 * violation of `configurationSchema`. Reachable before this spec because the old
 * ratio test admitted V/v < 0.01. Never remove the clamp.
 *
 * `Math.round` (half away from zero) is load-bearing and must not be "tidied" to
 * floor/trunc/half-to-even: `resolveSeriesCount(125, 2) = round(62.5) = 63` is
 * what `ai-battery-recommendation.test.ts` pins.
 */
export function resolveSeriesCount(
  systemVoltage: number,
  batteryVoltage: number,
): number {
  return Math.max(1, Math.round(systemVoltage / batteryVoltage));
}

/** Measure one battery voltage against the nominal system voltage. */
export function evaluateVoltageFit(
  systemVoltage: number,
  batteryVoltage: number,
): VoltageFit {
  const seriesCount = resolveSeriesCount(systemVoltage, batteryVoltage);
  const realisedVoltage = seriesCount * batteryVoltage;
  const deviationPercent =
    (Math.abs(realisedVoltage - systemVoltage) / systemVoltage) * 100;

  return {
    batteryVoltage,
    seriesCount,
    realisedVoltage,
    deviationPercent,
    compatible: deviationPercent <= NOMINAL_VOLTAGE_TOLERANCE_PERCENT,
  };
}

/**
 * Every compatible voltage WITH its series count and deviation.
 *
 * Exported by EBATT-500 for P02. P02 (EBATT-509) needs the INCOMPATIBLE
 * verdicts instead, so `buildVoltageExclusions` below calls
 * `evaluateVoltageFit` directly. The only callers here are
 * `findCompatibleVoltages` and tests.
 */
export function findCompatibleVoltageFits(
  systemVoltage: number,
  knownVoltages: readonly number[] = DEFAULT_BATTERY_VOLTAGES,
): VoltageFit[] {
  return knownVoltages
    .map((v) => evaluateVoltageFit(systemVoltage, v))
    .filter((fit) => fit.compatible);
}

/**
 * Battery voltages compatible with a nominal system voltage.
 *
 * ADR-0008: compatibility is a WINDOW on the realised series voltage, not exact
 * divisibility of a nominal label. A DC system voltage is a nominal LABEL — a
 * "110 V" bank is 9 x 12 = 108 V in the field — so demanding exact divisibility
 * excluded correct products, everything at the 125 V default included.
 *
 * Signature and return type are unchanged, so `selectBatteries` and every
 * existing caller are untouched.
 */
export function findCompatibleVoltages(
  systemVoltage: number,
  knownVoltages: readonly number[] = DEFAULT_BATTERY_VOLTAGES,
): number[] {
  return findCompatibleVoltageFits(systemVoltage, knownVoltages).map(
    (fit) => fit.batteryVoltage,
  );
}

// --- Voltage exclusions (EBATT-509) ---

/** One decimal for prose: `3 * 3.2` is `9.600000000000001` in IEEE-754. */
function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** The one place voltage-exclusion prose is written. */
function formatVoltageExclusion(
  systemVoltage: number,
  fit: VoltageFit,
  droppedCount: number,
  ranges: readonly string[],
): string {
  const arithmetic =
    `${fit.batteryVoltage} V units need ${fit.seriesCount} in series to reach ` +
    `${round1(fit.realisedVoltage)} V, ${fit.deviationPercent.toFixed(1)}% from the ` +
    `${systemVoltage} V system — outside the ±${NOMINAL_VOLTAGE_TOLERANCE_PERCENT}% window.`;

  if (droppedCount === 0) return arithmetic;

  const noun = droppedCount === 1 ? "candidate" : "candidates";
  const named = ranges.length > 0 ? ` (${ranges.join(", ")})` : "";
  return `${arithmetic} ${droppedCount} ${noun}${named} were excluded on voltage.`;
}

/**
 * Aggregate the voltages ADR-0008's window ruled out into user-facing entries.
 *
 * `dropped` is the rows the in-memory filters removed, keyed by nothing — this
 * function groups them by `nominal_voltage` itself, so a caller cannot group
 * them one way and count them another.
 *
 * An entry is emitted for every INCOMPATIBLE known voltage, including those
 * that cost nothing (`droppedCount: 0`). That is what makes the pre-query early
 * return explainable: the window arithmetic is knowable there, the catalogue is
 * not. A consumer that wants only the costly ones filters on `droppedCount`.
 */
function buildVoltageExclusions(
  systemVoltage: number,
  dropped: readonly BatteryRow[],
): VoltageExclusion[] {
  const byVoltage = new Map<number, BatteryRow[]>();
  for (const row of dropped) {
    const bucket = byVoltage.get(row.nominal_voltage);
    if (bucket) bucket.push(row);
    else byVoltage.set(row.nominal_voltage, [row]);
  }

  return DEFAULT_BATTERY_VOLTAGES.map((v) => evaluateVoltageFit(systemVoltage, v))
    .filter((fit) => !fit.compatible)
    .map((fit) => {
      const rows = byVoltage.get(fit.batteryVoltage) ?? [];
      const ranges = [
        ...new Set(
          rows.map((r) => r.product_range).filter((r): r is string => r !== null),
        ),
      ].slice(0, MAX_REPORTED_RANGES);

      return {
        cause: VOLTAGE_INCOMPATIBLE,
        batteryVoltage: fit.batteryVoltage,
        seriesCount: fit.seriesCount,
        realisedVoltage: fit.realisedVoltage,
        deviationPercent: fit.deviationPercent,
        droppedCount: rows.length,
        ranges,
        reason: formatVoltageExclusion(systemVoltage, fit, rows.length, ranges),
      };
    });
}

// --- Configuration ---

export function computeConfiguration(
  systemVoltage: number,
  batteryVoltage: number,
  requiredCapacityAh: number,
  batteryCapacityAh: number,
  weightKg: number | null,
): Configuration {
  // ADR-0008 / EBATT-500: one definition of the count, shared with the window.
  const cellsInSeries = resolveSeriesCount(systemVoltage, batteryVoltage);
  const stringsInParallel = Math.ceil(requiredCapacityAh / batteryCapacityAh);
  const totalUnits = cellsInSeries * stringsInParallel;
  const providedCapacityAh = batteryCapacityAh * stringsInParallel;
  const capacityMarginPercent =
    ((providedCapacityAh - requiredCapacityAh) / requiredCapacityAh) * 100;
  const totalWeightKg = weightKg !== null ? weightKg * totalUnits : null;

  return {
    cellsInSeries,
    stringsInParallel,
    totalUnits,
    totalWeightKg,
    providedCapacityAh,
    capacityMarginPercent,
  };
}

// --- Individual scoring functions ---

/**
 * Capacity fit: 100 at 10-30% margin, linear decrease outside.
 * Penalty for >MAX_PRACTICAL_STRINGS parallel strings.
 */
export function calculateCapacityFitScore(
  requiredAh: number,
  providedAh: number,
  stringsInParallel: number,
): number {
  const margin = ((providedAh - requiredAh) / requiredAh) * 100;

  let score: number;
  if (margin >= 10 && margin <= 30) {
    score = 100;
  } else if (margin < 10) {
    // Linear from 0 at margin=0% to 100 at margin=10%
    score = Math.max(0, (margin / 10) * 100);
  } else {
    // Linear decrease from 100 at 30% to 0 at 200%
    score = Math.max(0, 100 - ((margin - 30) / 170) * 100);
  }

  // EBATT-423: since `selectBatteries` now excludes candidates above
  // MAX_PRACTICAL_STRINGS outright, this penalty is unreachable via the
  // pipeline. Retained because the function is exported and directly tested,
  // and because removing it would churn tested behaviour for no gain.
  if (stringsInParallel > MAX_PRACTICAL_STRINGS) {
    score = Math.max(0, score - PARALLEL_STRING_PENALTY);
  }

  return Math.round(score * 100) / 100;
}

/**
 * Discharge rate adequacy: can the battery deliver required current?
 * Looks up rate at endVoltage and duration, interpolates if nearby.
 *
 * EBATT-423: this remains a 0-100 *ranking* term among eligible candidates
 * (§3.5) with its outputs unchanged. Eligibility is decided by
 * `evaluateDischargeAdequacy`, which shares `lookupDischargeRateA` with this
 * function so score and gate read the same published points.
 *
 * They differ on exactly one branch, deliberately: for a duration between two
 * published points this function keeps the chord (`mode: "chord"`, the default)
 * because a best estimate is the right input to a ranking term, while the gate
 * uses the published lower bound because the chord lies above the
 * manufacturer's curve. See `RateLookupMode` in `discharge-adequacy.ts`. Score
 * outputs are therefore unchanged by the gate (A6).
 */
export function calculateDischargeRateScore(
  dischargeRates: DischargeRateMap,
  endVoltagePerCell: number,
  durationMinutes: number,
  peakCurrentA: number | undefined,
  stringsInParallel: number,
): number {
  if (!peakCurrentA) {
    return UNKNOWN_DATA_SCORE;
  }

  const lookup = lookupDischargeRateA(
    dischargeRates,
    endVoltagePerCell,
    durationMinutes,
  );

  if (lookup.rate === null) {
    switch (lookup.basis) {
      case "no-rates":
        return NO_DISCHARGE_DATA_SCORE;
      case "no-rates-at-voltage":
        // Some discharge data exists, just not at this end voltage.
        return NO_DISCHARGE_DATA_SCORE + 10;
      default:
        // Duration too far from any known data point.
        return UNKNOWN_DATA_SCORE;
    }
  }

  const requiredPerString = peakCurrentA / stringsInParallel;
  if (lookup.rate >= requiredPerString) return 100;
  return Math.round((lookup.rate / requiredPerString) * 100 * 100) / 100;
}

/**
 * Specific energy of ONE unit (cell or monobloc), Wh/kg — the quantity the
 * `weightEfficiency` term ranks (EBATT-515; plan item P03, PRD §1.2).
 *
 * THE single definition. The normalisation set and the per-candidate score in
 * `selectBatteries` both call this; before EBATT-515 they were two hand-written
 * copies of an Ah/kg expression that could drift apart.
 *
 * Wh/kg, NOT Ah/kg: ampere-hours compare only units of equal voltage. A 12 V
 * monobloc is six 2 V cells in one case, so per-unit Ah/kg divided one cell's
 * charge by six cells' mass and scored every 12 V block six times too low.
 *
 * Per UNIT is also the BANK's figure: series and parallel multiply energy and mass
 * by the same count. No series count, realised voltage or system voltage belongs
 * here — feeding it `Configuration` would be wrong, not more precise.
 *
 * `null` (scored `UNKNOWN_DATA_SCORE`) when weight is absent or non-positive — the
 * guard the Ah/kg expression carried, unchanged.
 */
export function specificEnergyWhPerKg(
  battery: Pick<BatteryRow, "nominal_capacity_ah" | "nominal_voltage" | "weight_kg">,
): number | null {
  if (battery.weight_kg === null || battery.weight_kg <= 0) return null;
  return (battery.nominal_capacity_ah * battery.nominal_voltage) / battery.weight_kg;
}

/**
 * Weight efficiency: specific energy (Wh/kg, `specificEnergyWhPerKg`),
 * normalized across candidates. Best = 100, worst = 0. null weight =
 * UNKNOWN_DATA_SCORE.
 *
 * Basis-agnostic min-max arithmetic: the CALLER chooses the quantity.
 * EBATT-515 moved `selectBatteries` from Ah/kg to Wh/kg; this body did not change.
 */
export function calculateWeightEfficiencyScore(
  whPerKg: number | null,
  allWhPerKg: (number | null)[],
): number {
  if (whPerKg === null) return UNKNOWN_DATA_SCORE;

  const valid = allWhPerKg.filter((v): v is number => v !== null);
  if (valid.length <= 1) return 100;

  const min = Math.min(...valid);
  const max = Math.max(...valid);
  if (max === min) return 100;

  return Math.round(((whPerKg - min) / (max - min)) * 100 * 100) / 100;
}

// --- Reasoning generation ---
// EBATT-956 Sprint 1: `generateReasoning` moved verbatim to
// `selection-reasoning.ts` and is imported above.

// --- Application-context weight adjustment ---

/**
 * Resolve scoring weights based on application context.
 * Returns default weights if no application type is provided.
 * When criticality is "critical", moves CRITICAL_DISCHARGE_RATE_SHIFT from
 * capacityFit to dischargeRate (EBATT-522). Design life carries no weight in any
 * context (ADR-0009).
 */
export function getWeightsForContext(
  applicationType?: string,
  criticality?: string,
): AppliedWeights {
  const appType = applicationType as keyof typeof APPLICATION_WEIGHT_PROFILES | undefined;
  const base = appType && APPLICATION_WEIGHT_PROFILES[appType]
    ? { ...APPLICATION_WEIGHT_PROFILES[appType] }
    : { ...DEFAULT_WEIGHTS };

  let source = appType ? `${appType}` : "default";

  if (criticality === "critical") {
    const shift = Math.min(CRITICAL_DISCHARGE_RATE_SHIFT, base.capacityFit);
    base.dischargeRate += shift;
    base.capacityFit -= shift;
    source += " (critical)";
  }

  return { ...base, source };
}

// --- Catalogue window read ---

// EBATT-804: `fetchCatalogueWindow` and its page constants moved to
// `selection-catalogue-window.ts`; the ceiling stays on this module's public
// surface for existing importers.
export { MAX_SELECTION_CATALOGUE_PAGES } from "./selection-catalogue-window";

/**
 * EBATT-804: the capacity the engine COMPARES, on the IEEE 485 25 °C basis.
 * The served `BatteryRow` keeps its printed `nominal_capacity_ah`; only the
 * comparison inputs are converted (VLA-only, Table 1).
 */
const capacityOf = (b: BatteryRow): number =>
  capacityAtReferenceBasis(b.nominal_capacity_ah, refTempOf(b), b.chemistry);

// --- Main selection function ---

/**
 * Select and rank batteries based on system requirements.
 * Returns top N candidates scored on capacity fit, discharge rate and
 * weight efficiency (ADR-0009: design life is disclosed, not ranked).
 * A caller-confirmed design-life requirement (opts only) may exclude or rank
 * down after scoring; it never changes a score (ADR-0009).
 */
export async function selectBatteries(
  db: D1Database,
  visibility: BatteryVisibility,
  input: SelectionInput,
  opts?: {
    requiredCurrentResolver?: RequiredCurrentResolver;
    /**
     * EBATT-526 (ADR-0009 §Decision.1). HERE and never on `input`: only the two
     * API routes pass a fourth argument; no model-callable path does (first guard).
     */
    designLifeRequirement?: DesignLifeRequirement;
  },
): Promise<SelectionResult> {
  const startTime = performance.now();
  const requiredCurrentResolver =
    opts?.requiredCurrentResolver ?? DEFAULT_REQUIRED_CURRENT_RESOLVER;
  const designLife = opts?.designLifeRequirement;

  const weights = getWeightsForContext(input.applicationType, input.criticality);
  const endVoltagePerCell = input.endVoltagePerCell ?? defaultEndVoltageFor(input.chemistry);

  // Step 1: Find compatible battery voltages
  const compatibleVoltages = findCompatibleVoltages(input.systemVoltage);
  if (compatibleVoltages.length === 0) {
    // Early return A. D1 has NOT been queried; pass no dropped rows, so every
    // entry carries droppedCount 0 and claims nothing about the catalogue.
    return emptyResult(
      input, 0, 0, performance.now() - startTime, [], endVoltagePerCell,
      buildVoltageExclusions(input.systemVoltage, []),
      summariseDesignLife(designLife, []),
    );
  }

  // Step 2: Query candidates from D1 (catalog + user batteries)
  const minCapacity = input.requiredCapacityAh / MAX_PARALLEL_STRINGS_HEURISTIC;
  const maxCapacity = input.requiredCapacityAh * 5;
  // EBATT-804: the SQL filter reads the RAW (20 °C) column, so the lower bound
  // is widened by the MAX Table 1 factor — a 20 °C row's 25 °C-basis value is
  // higher than its printed one and can sit below `minCapacity`. The upper
  // bound needs no widening (conversion only raises a value) but the converted
  // value must still be re-checked: a 20 °C row can convert above `maxCapacity`.
  // The widened read is a SUPERSET — it also admits non-VLA rows between the
  // widened and true minimum — so the re-filter is mandatory, not an
  // optimisation (EBATT-527's 9.99 Ah edge must stay excluded).
  const readRows = await fetchCatalogueWindow(
    db, visibility, input.chemistry, minCapacity / MAX_REFERENCE_BASIS_FACTOR, maxCapacity,
  );
  const allCandidates = readRows.filter(
    (b) => capacityOf(b) >= minCapacity && capacityOf(b) <= maxCapacity,
  );

  // Filter by compatible voltages
  const candidates = allCandidates.filter((b) =>
    compatibleVoltages.includes(b.nominal_voltage),
  );

  // Step 2b: Query user batteries if userId provided
  const userCandidates = input.userId
    ? await getUserBatteriesForSelection(db, input.userId, input.chemistry, minCapacity)
    : [];
  const userCandidatesFiltered = userCandidates.filter((uc) =>
    compatibleVoltages.includes(uc.battery.nominal_voltage),
  );

  // EBATT-509: the complement of the two filters above, same predicate, so the
  // rows reported as voltage-dropped are exactly the rows those filters removed.
  // Early return B and the main return both carry the result.
  const droppedOnVoltage: BatteryRow[] = [
    ...allCandidates.filter((b) => !compatibleVoltages.includes(b.nominal_voltage)),
    ...userCandidates
      .filter((uc) => !compatibleVoltages.includes(uc.battery.nominal_voltage))
      .map((uc) => uc.battery),
  ];
  const voltageExclusions = buildVoltageExclusions(input.systemVoltage, droppedOnVoltage);

  if (candidates.length === 0 && userCandidatesFiltered.length === 0) {
    return emptyResult(
      input,
      allCandidates.length + userCandidates.length,
      0,
      performance.now() - startTime,
      compatibleVoltages,
      endVoltagePerCell,
      voltageExclusions,
      summariseDesignLife(designLife, []),
    );
  }

  // Step 3: Fetch discharge rates for catalog candidates
  type CandidateEntry = {
    battery: BatteryRow;
    rates: DischargeRateMap;
    source: "catalog" | "user";
    sourceId?: string;
  };
  const candidatesWithRates: CandidateEntry[] = [];

  // Sort by proximity to required capacity, then cap at 30 for performance.
  // EBATT-804: compare 25 °C-basis capacity on both sides.
  const sortedByProximity = [...candidates].sort((a, b) => {
    const distA = Math.abs(capacityOf(a) - input.requiredCapacityAh);
    const distB = Math.abs(capacityOf(b) - input.requiredCapacityAh);
    return distA - distB;
  });
  const cappedCandidates = sortedByProximity.slice(0, 30);

  const rateResults = await Promise.all(
    cappedCandidates.map((b) => getBatteryById(db, visibility, b.id)),
  );

  for (let i = 0; i < cappedCandidates.length; i++) {
    const result = rateResults[i];
    if (result) {
      candidatesWithRates.push({
        battery: result.battery,
        rates: result.discharge_rates,
        source: "catalog",
      });
    }
  }

  // Merge user batteries (already have rates from bridge)
  for (const uc of userCandidatesFiltered) {
    candidatesWithRates.push({
      battery: uc.battery,
      rates: uc.rates,
      source: "user",
      sourceId: uc.sourceId,
    });
  }

  // Step 4: Compute configurations and collect normalization data
  // EBATT-804: capacity fit compares the 25 °C-basis capacity; the served row is
  // not mutated.
  const configs: Configuration[] = candidatesWithRates.map(({ battery }) =>
    computeConfiguration(
      input.systemVoltage,
      battery.nominal_voltage,
      input.requiredCapacityAh,
      capacityOf(battery),
      battery.weight_kg,
    ),
  );

  const allWhPerKg: (number | null)[] = candidatesWithRates.map(({ battery }) =>
    specificEnergyWhPerKg(battery),
  );

  // Step 5: Score each candidate.
  // Ordering is load-bearing (A6): scoring runs over the FULL candidate set,
  // because `allWhPerKg` normalizes against the min/max of that set. Filtering
  // before scoring would shift those bounds and silently change the scores of
  // candidates that survive the gate.
  // EBATT-956: the peak is checked at `peakDurationMinutes` (default 1 min),
  // never at the backup duration; the continuous current is checked at the
  // backup duration.
  const peakDurationMinutes = input.peakDurationMinutes ?? 1;
  const scored: { entry: RankedBattery; checks: DischargeChecks }[] =
    candidatesWithRates.map(
    ({ battery, rates, source, sourceId }, idx) => {
      const config = configs[idx];
      const whPerKg = specificEnergyWhPerKg(battery);
      // EBATT-804: both the ranking term and the adequacy gate read the same
      // 25 °C-basis ampacity. `specificEnergyWhPerKg` stays on the printed
      // physical values — it is not a capacity comparison.
      const refRates = rateMapAtReferenceBasis(
        rates,
        refTempOf(battery),
        battery.chemistry,
      );

      const capacityFit = calculateCapacityFitScore(
        input.requiredCapacityAh,
        config.providedCapacityAh,
        config.stringsInParallel,
      );

      const checks = evaluateDischargeChecks(
        refRates,
        endVoltagePerCell,
        {
          peakCurrentA: input.peakCurrentA,
          peakDurationMinutes,
          continuousCurrentA: input.continuousCurrentA,
          dischargeTimeMinutes: input.dischargeTimeMinutes,
        },
        config.stringsInParallel,
        requiredCurrentResolver,
      );

      // The rank score takes the weaker (minimum) of the supplied checks; with
      // one check supplied it uses that check's score; with neither it keeps
      // today's no-peak behaviour (UNKNOWN_DATA_SCORE, 50).
      const peakScore = calculateDischargeRateScore(
        refRates,
        endVoltagePerCell,
        peakDurationMinutes,
        input.peakCurrentA,
        config.stringsInParallel,
      );
      const continuousScore =
        input.continuousCurrentA === undefined
          ? null
          : calculateDischargeRateScore(
              refRates,
              endVoltagePerCell,
              input.dischargeTimeMinutes,
              input.continuousCurrentA,
              config.stringsInParallel,
            );
      const dischargeRateAdequacy =
        continuousScore === null
          ? peakScore
          : input.peakCurrentA === undefined
            ? continuousScore
            : Math.min(peakScore, continuousScore);

      const weightEfficiency = calculateWeightEfficiencyScore(
        whPerKg,
        allWhPerKg,
      );

      // ADR-0009: design life is not ranked (EBATT-522) and not scored
      // (EBATT-524). It is disclosed by `generateReasoning`.
      const composite = Math.round(
        (weights.capacityFit * capacityFit +
          weights.dischargeRate * dischargeRateAdequacy +
          weights.weightEfficiency * weightEfficiency) *
          100,
      ) / 100;

      const score: Score = {
        composite,
        capacityFit,
        dischargeRateAdequacy,
        weightEfficiency,
      };

      // EBATT-976: computed from the RAW published map (not the 25 °C-basis
      // conversion) and only for catalogue rows: the replacement line names the
      // catalogue. The flag never reaches a score or a membership decision.
      const dataQuality =
        source === "catalog"
          ? assessCatalogueRateQuality(battery, rates)
          : null;

      const reasoning = generateReasoning(
        battery,
        config,
        checks,
        input.temperatureMin,
        input.temperatureMax,
        dataQuality,
      );

      return {
        entry: {
          battery,
          score,
          configuration: config,
          reasoning,
          source,
          sourceId,
          ...(dataQuality ? { dataQuality } : {}),
        },
        checks,
      };
    },
  );

  // Step 5b: Partition into eligible and excluded (EBATT-423, §3.1-§3.3).
  // One cause per candidate, first match wins — deterministic and testable.
  // EBATT-526: a design-life requirement is tested LAST and only here, after every
  // score exists — it moves a candidate between the lists or down the sort, never
  // changes a score. Without one, the `!designLife` branch is the old `else`.
  const ranked: RankedBattery[] = [];
  const excluded: ExcludedCandidate[] = [];
  const lifeVerdicts: DesignLifeVerdict[] = [];
  const lifeTier = new Map<RankedBattery, 0 | 1>();

  // EBATT-956: both supplied checks gate. Peak is tested first, so if both fail
  // its status/basis selects the single exclusion cause; the reason still
  // reports both checks.
  type FailingVerdict = Extract<DischargeVerdict, { status: "no-data" | "inadequate" }>;
  const failedCheck = (v: DischargeVerdict): FailingVerdict | null =>
    v.status === "no-data" || v.status === "inadequate" ? v : null;

  for (const { entry, checks } of scored) {
    const failed =
      failedCheck(checks.peak.verdict) ?? failedCheck(checks.continuous.verdict);
    const identity = {
      batteryId: entry.battery.id,
      manufacturer: entry.battery.manufacturer,
      modelName: entry.battery.model_name,
      source: entry.source,
      sourceId: entry.sourceId,
    };

    if (entry.configuration.stringsInParallel > MAX_PRACTICAL_STRINGS) {
      excluded.push({
        ...identity,
        cause: "parallel_strings_exceeded",
        reason:
          `Requires ${entry.configuration.stringsInParallel} parallel strings, ` +
          `above the practical maximum of ${MAX_PRACTICAL_STRINGS}.`,
      });
    } else if (failed) {
      excluded.push({
        ...identity,
        cause: failed.status === "no-data" ? "discharge_data_absent" : "discharge_below_required",
        reason: formatDischargeChecks(checks, entry.configuration.stringsInParallel),
        // EBATT-443: the reason says WHY in prose; this is the same fact in a
        // form a consumer can branch on without parsing English.
        basis: failed.basis,
      });
    } else if (!designLife) {
      ranked.push(entry);
    } else {
      const life = assessDesignLife(entry.battery.design_life_years, designLife);
      lifeVerdicts.push(life);
      const lifeCause = designLifeExclusionCause(life);
      if (lifeCause) {
        excluded.push({ ...identity, cause: lifeCause, reason: formatDesignLifeExclusion(life) });
      } else {
        const kept = { ...entry, reasoning: [...entry.reasoning, formatDesignLifeReasoning(life)] };
        lifeTier.set(kept, designLifeTier(life));
        ranked.push(kept);
      }
    }
  }

  // Step 6: Sort by composite descending, tiebreak by model name.
  // EBATT-526: a user-confirmed SOFT target first sorts candidates not shown to
  // meet it after those that do. The tier is 0 for everyone otherwise, so this is
  // inert without one. The rank-down lives here, never in `score` (ADR-0009).
  ranked.sort((a, b) => {
    const tier = (lifeTier.get(a) ?? 0) - (lifeTier.get(b) ?? 0);
    if (tier !== 0) return tier;
    if (b.score.composite !== a.score.composite) {
      return b.score.composite - a.score.composite;
    }
    return a.battery.model_name.localeCompare(b.battery.model_name);
  });

  // Step 7: Return top N.
  // `excluded` is deliberately NOT truncated by maxResults — §3.4 requires the
  // user to see why the list shrank, and truncating the explanation would
  // recreate the silent drop §6 forbids.
  const topN = ranked.slice(0, input.maxResults);
  const recommendation = topN.length > 0 ? topN[0] : null;
  const alternatives = topN.slice(1);

  const designLifeAssessment = summariseDesignLife(designLife, lifeVerdicts);
  return {
    recommendation,
    alternatives,
    excluded,
    voltageExclusions,
    // EBATT-526: absent unless a requirement was supplied (D7).
    ...(designLifeAssessment ? { designLifeAssessment } : {}),
    metadata: {
      criteriaUsed: input,
      candidatesEvaluated: allCandidates.length + userCandidates.length,
      candidatesFiltered: candidates.length + userCandidatesFiltered.length,
      candidatesInRange: candidates.length + userCandidatesFiltered.length,
      candidatesChecked: candidatesWithRates.length,
      candidatesQualified: ranked.length,
      candidatesExcluded: excluded.length,
      processingTimeMs: Math.round(performance.now() - startTime),
      voltageConfigurationsConsidered: compatibleVoltages,
      appliedWeights: weights,
      // EBATT-443: the RESOLVED end voltage. `criteriaUsed.endVoltagePerCell` is
      // the raw input and is undefined whenever the ADR-019 default applied.
      endVoltagePerCell,
    },
  };
}

function emptyResult(
  input: SelectionInput,
  evaluated: number,
  filtered: number,
  elapsedMs: number,
  voltages: number[],
  endVoltagePerCell: number,
  // Required, not defaulted (EBATT-509 §4.5): a default is how "populated on
  // every return path" would silently stop being true for a new caller.
  voltageExclusions: VoltageExclusion[],
  // Required for the same reason as voltageExclusions (EBATT-526 D7).
  designLifeAssessment: DesignLifeAssessment | undefined,
): SelectionResult {
  return {
    recommendation: null,
    alternatives: [],
    // No candidate reached scoring on either early-return path, so `excluded`
    // has nothing to explain and is always present, never undefined. What was
    // ruled out on voltage is carried separately by `voltageExclusions`.
    excluded: [],
    voltageExclusions,
    ...(designLifeAssessment ? { designLifeAssessment } : {}),
    metadata: {
      criteriaUsed: input,
      candidatesEvaluated: evaluated,
      candidatesFiltered: filtered,
      candidatesInRange: filtered,
      candidatesChecked: 0,
      candidatesQualified: 0,
      candidatesExcluded: 0,
      processingTimeMs: Math.round(elapsedMs),
      voltageConfigurationsConsidered: voltages,
      // Always populated, on this early-return path too: "the engine resolves
      // one end voltage per request" is only true if it survives every exit.
      endVoltagePerCell,
    },
  };
}
