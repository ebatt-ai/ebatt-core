/**
 * Zod schemas for battery selection algorithm (EBATT-006A).
 * Input validation, scoring weights, and output types.
 */
import { z } from "zod";
import { DEFAULT_EODV_VPC } from "@/lib/calculations/shared/voltage-tables";
import { BATTERY_CHEMISTRIES, batteryRowSchema } from "./schemas";
import type { BatteryChemistry } from "./schemas";
import { designLifeAssessmentSchema } from "./design-life-schemas";
import { CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY } from "./catalogue-rate-quality";

// --- Scoring weights (tunable constants) ---

/**
 * Composite weights with NO design-life share (ADR-0009; EBATT-522, plan item P04).
 *
 * Design life is a disclosed fact and, from plan item P06, a user-confirmed
 * constraint. It is not a ranking axis: min-max normalisation scored the
 * shortest-lived candidate 0 for MEETING a requirement, and with no price column
 * "longer is better" is not a cost argument (ADR-0009 §Context).
 *
 * Its share was redistributed by PROPORTIONAL RESCALE: each surviving weight is
 * its pre-ADR value / (1 - the pre-ADR designLife weight). That scales every
 * composite in a request by one positive constant, so the ranking is the pre-ADR
 * ranking with the design-life term deleted. The fractions show the preserved
 * ratio: pre-ADR default 0.35 : 0.25 : 0.20 (designLife 0.20) = 7 : 5 : 4, over 16.
 *
 * There is no design-life key: EBATT-524 (plan P05) retired it with
 * `score.designLife`. Do not reintroduce one — a design-life requirement is a
 * user-confirmed CONSTRAINT (ADR-0009 §Decision.1, plan P06), never a weight.
 */
export const DEFAULT_WEIGHTS = {
  capacityFit: 7 / 16,
  dischargeRate: 5 / 16,
  weightEfficiency: 4 / 16,
} as const;

/** Max parallel strings before reliability penalty. */
export const MAX_PRACTICAL_STRINGS = 4;

/** Penalty points for exceeding MAX_PRACTICAL_STRINGS. */
export const PARALLEL_STRING_PENALTY = 20;

/** Max parallel strings considered in minimum capacity heuristic. */
export const MAX_PARALLEL_STRINGS_HEURISTIC = 10;

/** Score for batteries with unknown data (null weight). */
export const UNKNOWN_DATA_SCORE = 50;

/** Score for batteries with no discharge rate data at all. */
export const NO_DISCHARGE_DATA_SCORE = 30;

/**
 * Tolerance on the REALISED SERIES VOLTAGE, as a percentage of the nominal
 * system voltage. ADR-0008 rules that compatibility is a window and leaves the
 * number to this spec (EBATT-500 §2.2).
 *
 * The feasible band is [4.00%, 6.67%) and is fixed by committed behaviour, not
 * by preference:
 *   - >= 4.00% is REQUIRED: 12 V at 125 V realises 10 x 12 = 120 V (4.00% low).
 *     Below this the ST Range stays unreachable at DEFAULTS.SYSTEM_VOLTAGE.
 *   - <  6.67% is REQUIRED: 3.2 V at 24 V realises 8 x 3.2 = 25.6 V (6.67%
 *     high). At or above it the window silently admits LiFePO4 at 24 V and
 *     breaks selection-engine.test.ts's 24 V case, which no ruling overturns.
 *
 * NEVER apply this to the ratio (systemVoltage / batteryVoltage). ADR-0008
 * §Alternatives rejects that explicitly: 110/12 = 9.17 is a real 8% gap, not a
 * float artifact, and a tolerance on a ratio does not express the domain.
 */
export const NOMINAL_VOLTAGE_TOLERANCE_PERCENT = 5;

/**
 * The battery nominal voltages the selector considers. Lifted out of
 * `findCompatibleVoltages`'s default parameter so the window function, the
 * tolerance rationale above and the tests all read ONE list.
 */
export const DEFAULT_BATTERY_VOLTAGES = [2.0, 3.2, 6.0, 12.0] as const;

/**
 * One battery voltage measured against a nominal system voltage.
 *
 * `seriesCount` is the SINGLE definition of "units in series" — EBATT-500
 * removed the second one at `computeConfiguration`. A consumer that needs the
 * count must read it from here rather than recomputing it.
 *
 * A plain interface and NOT a zod schema: nothing crosses an API boundary as a
 * `VoltageFit`, and `selection-schemas.ts` is imported by client components
 * (see the `excludedCandidateSchema.basis` note below), so it stays free of
 * avoidable structure.
 */
export interface VoltageFit {
  /** Battery nominal voltage, V. */
  batteryVoltage: number;
  /** Whole units in series, always >= 1. */
  seriesCount: number;
  /** `seriesCount * batteryVoltage`, V. The bank the field actually builds. */
  realisedVoltage: number;
  /** `|realisedVoltage - systemVoltage| / systemVoltage * 100`. */
  deviationPercent: number;
  /** `deviationPercent <= NOMINAL_VOLTAGE_TOLERANCE_PERCENT`. */
  compatible: boolean;
}

/**
 * Default end voltages per cell by CATALOGUE chemistry (V/cell).
 *
 * DERIVED, never restated. ADR-019 (a) rules the lead-acid default at 1.85 and
 * (a.2) LiFePO4 at 2.80; EBATT-441 landed both in `DEFAULT_EODV_VPC`. This is a
 * VOCABULARY MAP from the catalogue's chemistry names onto that table, not a
 * second opinion about the numbers — EBATT-408 exists because three
 * independently-authored end-voltage tables disagreed (`discharge-rules.ts:36-40`).
 *
 * `Record<BatteryChemistry, number>` and NOT `Record<string, number>`: totality
 * is what makes the removed `?? 1.75` fallback unreachable at the type level.
 */
export const DEFAULT_END_VOLTAGE: Record<BatteryChemistry, number> = {
  VRLA: DEFAULT_EODV_VPC.vrla,
  VLA: DEFAULT_EODV_VPC.vla,
  LiFePO4: DEFAULT_EODV_VPC.lithium,
  NiCd: DEFAULT_EODV_VPC.nicad,
};

/**
 * EBATT-443. Unreachable from typed code — `SelectionInput.chemistry` is
 * `z.enum(BATTERY_CHEMISTRIES)` and the record above is TOTAL over that union.
 * It THROWS rather than returning a number, following `engine-ieee485.ts:58-72`
 * (EBATT-432 / #715) exactly: the old `?? 1.75` applied the *lead-acid* default
 * to an unknown chemistry, i.e. a fallback sitting at one arbitrary point of the
 * range it fell back from. Never restore a numeric fallback here.
 *
 * The parameter is `string`, not `BatteryChemistry`, on purpose: the point is to
 * catch an untyped caller. Tightening it would make the throw unreachable.
 */
export function defaultEndVoltageFor(chemistry: string): number {
  const v = (DEFAULT_END_VOLTAGE as Record<string, number | undefined>)[chemistry];
  if (v === undefined) {
    throw new Error(
      `Battery selection: no adjudicated default end voltage for chemistry "${chemistry}"`,
    );
  }
  return v;
}

// --- Application context types ---

export const APPLICATION_TYPES = [
  "substation",
  "telecom",
  "ups",
  "industrial",
  "renewable",
] as const;
export type ApplicationType = (typeof APPLICATION_TYPES)[number];

export const CRITICALITY_LEVELS = ["critical", "essential", "standard"] as const;
export type CriticalityLevel = (typeof CRITICALITY_LEVELS)[number];

/** Scoring weight set — mutable copy for application-context adjustment. */
export interface ScoringWeights {
  capacityFit: number;
  dischargeRate: number;
  weightEfficiency: number;
}

/**
 * Weight profiles per application type: the proportional rescale described on
 * `DEFAULT_WEIGHTS`, per profile. Pre-ADR capacityFit : dischargeRate :
 * weightEfficiency (designLife) -> integer ratio / denominator:
 *   substation 0.30 : 0.30 : 0.10 (0.30) -> 3 : 3 : 1 / 7
 *   telecom    0.35 : 0.20 : 0.25 (0.20) -> 7 : 4 : 5 / 16
 *   ups        0.40 : 0.30 : 0.15 (0.15) -> 8 : 6 : 3 / 17
 *   industrial 0.30 : 0.25 : 0.20 (0.25) -> 6 : 5 : 4 / 15
 *   renewable  0.25 : 0.20 : 0.20 (0.35) -> 5 : 4 : 4 / 13
 */
export const APPLICATION_WEIGHT_PROFILES: Record<
  ApplicationType,
  ScoringWeights
> = {
  substation: { capacityFit: 3 / 7,  dischargeRate: 3 / 7,  weightEfficiency: 1 / 7 },
  telecom:    { capacityFit: 7 / 16, dischargeRate: 4 / 16, weightEfficiency: 5 / 16 },
  ups:        { capacityFit: 8 / 17, dischargeRate: 6 / 17, weightEfficiency: 3 / 17 },
  industrial: { capacityFit: 6 / 15, dischargeRate: 5 / 15, weightEfficiency: 4 / 15 },
  renewable:  { capacityFit: 5 / 13, dischargeRate: 4 / 13, weightEfficiency: 4 / 13 },
} as const;

/**
 * When criticality is "critical", move this much weight FROM capacityFit TO
 * dischargeRate (EBATT-522; plan rev 1 Decision point 5, Option C). Absolute, and
 * applied after the rescale above. The smallest capacityFit is renewable's
 * 5/13 (about 0.385), so the clamp in `getWeightsForContext` never binds.
 *
 * Replaces `CRITICAL_DESIGN_LIFE_BOOST`, which moved 0.10 from weightEfficiency
 * INTO design life and zeroed substation's weightEfficiency (0.10 - 0.10).
 * Taking it from weightEfficiency again would reproduce that collapse.
 *
 * Ranking effect (EBATT-522 spec §2.3): after EBATT-423's gate, every RANKED
 * candidate in one request has the same dischargeRateAdequacy (100 with a peak
 * current and a published curve that falls with duration, 50 without a peak
 * current). This shift therefore adds the same amount to every composite and
 * re-ranks only by lowering capacityFit relative to weightEfficiency.
 */
export const CRITICAL_DISCHARGE_RATE_SHIFT = 0.10;

// --- Input schema ---

/**
 * Model- and API-facing current-check inputs. Shared by `selectionInputSchema`
 * and the `recommendBatteries` tool schema so the two cannot drift.
 * `peakDurationMinutes` is OPTIONAL: the default 1 is resolved in
 * `selectBatteries`, so every existing typed `SelectionInput` literal keeps
 * compiling (a zod `.default()` would make it required in `z.infer`).
 */
export const dischargeCurrentCheckFields = {
  continuousCurrentA: z
    .number()
    .positive()
    .optional()
    .describe("Continuous discharge current in amps (from the IEEE 485 avgCurrentA)"),
  peakDurationMinutes: z
    .number()
    .positive()
    .optional()
    .describe("Duration of the peak current in minutes; omitted means 1"),
};

export const selectionInputSchema = z.object({
  requiredCapacityAh: z
    .number()
    .positive("Required capacity must be positive"),
  systemVoltage: z
    .number()
    .positive("System voltage must be positive"),
  chemistry: z.enum(BATTERY_CHEMISTRIES),
  dischargeTimeMinutes: z
    .number()
    .positive("Discharge time must be positive"),
  endVoltagePerCell: z
    .number()
    .positive()
    .optional(),
  peakCurrentA: z
    .number()
    .positive()
    .optional(),
  ...dischargeCurrentCheckFields,
  applicationType: z
    .enum(APPLICATION_TYPES)
    .optional(),
  temperatureMin: z
    .number()
    .min(-40)
    .max(55)
    .optional(),
  temperatureMax: z
    .number()
    .min(-40)
    .max(55)
    .optional(),
  criticality: z
    .enum(CRITICALITY_LEVELS)
    .optional(),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(5),
  userId: z.string().optional(),
});

export type SelectionInput = z.infer<typeof selectionInputSchema>;

// --- Output types ---

/**
 * Per-candidate score. No design-life sub-score (ADR-0009; EBATT-524): design
 * life is disclosed in `reasoning`, never scored. `design_results` rows written
 * before EBATT-524 still carry `designLife`; no production reader parses or reads
 * it (EBATT-524 SPEC §2.4), and `z.object` strips it if one ever does.
 */
export const scoreSchema = z.object({
  composite: z.number().min(0).max(100),
  capacityFit: z.number().min(0).max(100),
  dischargeRateAdequacy: z.number().min(0).max(100),
  weightEfficiency: z.number().min(0).max(100),
});

export type Score = z.infer<typeof scoreSchema>;

export const configurationSchema = z.object({
  cellsInSeries: z.number().int().positive(),
  stringsInParallel: z.number().int().positive(),
  totalUnits: z.number().int().positive(),
  totalWeightKg: z.number().nullable(),
  providedCapacityAh: z.number().positive(),
  capacityMarginPercent: z.number(),
});

export type Configuration = z.infer<typeof configurationSchema>;

/**
 * EBATT-976: a catalogue battery's published rates imply more than the rated
 * capacity. A caveat, never an eligibility cause — a consumer that ignores it
 * still sees a ranked battery.
 */
export const batteryDataQualitySchema = z.object({
  code: z.literal(CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY),
  detail: z.string(),
});

export type BatteryDataQuality = z.infer<typeof batteryDataQualitySchema>;

export const rankedBatterySchema = z.object({
  battery: batteryRowSchema,
  score: scoreSchema,
  configuration: configurationSchema,
  reasoning: z.array(z.string()),
  source: z.enum(["catalog", "user"]).optional(),
  sourceId: z.string().optional(),
  /** EBATT-976: absent means no catalogue data-quality caveat. */
  dataQuality: batteryDataQualitySchema.optional(),
});

export type RankedBattery = z.infer<typeof rankedBatterySchema>;

export const appliedWeightsSchema = z.object({
  capacityFit: z.number(),
  dischargeRate: z.number(),
  weightEfficiency: z.number(),
  source: z.string(),
});

export type AppliedWeights = z.infer<typeof appliedWeightsSchema>;

export const selectionMetadataSchema = z.object({
  criteriaUsed: selectionInputSchema,
  candidatesEvaluated: z.number().int().min(0),
  candidatesFiltered: z.number().int().min(0),
  /** Voltage-compatible rows before the 30-candidate cap and the rate gate. */
  candidatesInRange: z.number().int().min(0).optional(),
  /** Rows actually rate-checked: the capped catalogue set plus user batteries. */
  candidatesChecked: z.number().int().min(0).optional(),
  /** Candidates that cleared every gate and are in `ranked`. */
  candidatesQualified: z.number().int().min(0).optional(),
  /** Candidates in `excluded`; `candidatesQualified + candidatesExcluded === candidatesChecked`. */
  candidatesExcluded: z.number().int().min(0).optional(),
  processingTimeMs: z.number().min(0),
  voltageConfigurationsConsidered: z.array(z.number()),
  appliedWeights: appliedWeightsSchema.optional(),
  /**
   * EBATT-443: the V/cell the engine actually RESOLVED — `input.endVoltagePerCell`
   * when supplied, otherwise ADR-019's adjudicated default via
   * `defaultEndVoltageFor`. Never read this as "the caller supplied it";
   * `criteriaUsed.endVoltagePerCell` is the raw input and is `undefined` on the
   * default path, which is why the resolution was previously unobservable.
   *
   * Optional in the schema ONLY so the six existing metadata fixtures keep
   * compiling. `selectBatteries` populates it on every return path, including
   * both `emptyResult` early returns, and tests pin that.
   */
  endVoltagePerCell: z.number().positive().optional(),
});

export type SelectionMetadata = z.infer<typeof selectionMetadataSchema>;

export type SelectionCounts = Pick<
  SelectionMetadata,
  | "candidatesEvaluated"
  | "candidatesFiltered"
  | "candidatesInRange"
  | "candidatesChecked"
  | "candidatesQualified"
  | "candidatesExcluded"
>;

/** ONE projection of engine metadata into a recommendation tool result. */
export function selectionCountFields(metadata: SelectionMetadata): SelectionCounts {
  return {
    candidatesEvaluated: metadata.candidatesEvaluated,
    candidatesFiltered: metadata.candidatesFiltered,
    candidatesInRange: metadata.candidatesInRange,
    candidatesChecked: metadata.candidatesChecked,
    candidatesQualified: metadata.candidatesQualified,
    candidatesExcluded: metadata.candidatesExcluded,
  };
}

// --- Exclusions (EBATT-423, spec §3.1/§3.4) ---

/**
 * Why a candidate was removed from the result set. Ordered by the precedence
 * the pipeline applies; a candidate carries exactly one cause.
 *
 * EBATT-509 adds `voltage_incompatible` (ADR-0008 §Decision.1). It is the one
 * member the engine does NOT emit on `excludedCandidateSchema`: voltage drops
 * are reported AGGREGATED, on `selectionResultSchema.voltageExclusions`, for the
 * reasons on `voltageExclusionSchema`. It lives here anyway so the two channels
 * share one vocabulary and `ExclusionCause` stays the complete list of reasons a
 * candidate can disappear.
 */
export const EXCLUSION_CAUSES = [
  "parallel_strings_exceeded",
  "discharge_data_absent",
  "discharge_below_required",
  "voltage_incompatible",
  // EBATT-526 (ADR-0009 §Decision.1): emitted ONLY under a user-confirmed hard
  // design-life requirement, and tested LAST — a candidate that fails an
  // engineering gate carries that cause instead.
  "design_life_data_absent",
  "design_life_below_required",
] as const;
export type ExclusionCause = (typeof EXCLUSION_CAUSES)[number];

/** Shared so the aggregate channel and the cause list cannot drift. */
export const VOLTAGE_INCOMPATIBLE = "voltage_incompatible" as const;

/**
 * An excluded candidate. `manufacturer`/`modelName` go beyond a bare id because
 * §3.4 requires the *user* to see why the list shrank, and a numeric id is not
 * user-facing. `source`/`sourceId` disambiguate catalog from user batteries,
 * whose ids share a numeric space.
 */
export const excludedCandidateSchema = z.object({
  batteryId: z.number().int().positive(),
  manufacturer: z.string(),
  modelName: z.string(),
  cause: z.enum(EXCLUSION_CAUSES),
  reason: z.string(),
  /**
   * EBATT-443: the `RateLookupBasis` behind a discharge exclusion, so the reason
   * is machine-checkable and not only English prose. Absent for
   * `parallel_strings_exceeded` and the two design-life causes (EBATT-526),
   * none of which has a discharge lookup behind it.
   *
   * `z.string()` and deliberately NOT a `z.enum` over `RateLookupBasis`: this
   * module is imported by client components, which rely on structural typing
   * precisely so it never starts pulling in the battery calculation modules
   * (`ExcludedCandidatesPanel.tsx:14-16`). Importing the union here would create
   * that edge.
   */
  basis: z.string().optional(),
  source: z.enum(["catalog", "user"]).optional(),
  sourceId: z.string().optional(),
});

export type ExcludedCandidate = z.infer<typeof excludedCandidateSchema>;

// --- Voltage exclusions (EBATT-509, spec §4.2/§4.3) ---

/**
 * Distinct `product_range` values named on a voltage exclusion before the list
 * is truncated. Bounds the payload without bounding the COUNT: `droppedCount`
 * is always exact, `ranges` is a sample. ADR-0008's user question is "why did
 * the ST Range vanish", so ranges are what the entry names — not model names,
 * of which there may be 64 and of which none is the answer.
 */
export const MAX_REPORTED_RANGES = 5;

/**
 * One battery voltage ruled out for this system voltage, with everything it
 * cost the user (EBATT-509; ADR-0008 §Decision.1).
 *
 * AGGREGATED, one entry per voltage — not one per dropped candidate. `excluded`
 * is deliberately never truncated (`selection-engine.ts:629-632`) and the
 * voltage filter runs against a page of up to 100 rows, so per-candidate
 * entries would let one incompatible voltage bury every discharge exclusion
 * behind 100 near-identical lines. Plan rev 1, Decision point 3, Option B.
 *
 * Fields 1-4 are `VoltageFit` minus `compatible` (always false here); they are
 * copied rather than nested so a consumer reads one flat shape and so this
 * schema does not depend on a non-zod interface.
 */
export const voltageExclusionSchema = z.object({
  /** Always `voltage_incompatible`. Present so the two channels read alike. */
  cause: z.literal(VOLTAGE_INCOMPATIBLE),
  /** Battery nominal voltage that was ruled out, V. */
  batteryVoltage: z.number().positive(),
  /** Whole units in series the window function chose, always >= 1. */
  seriesCount: z.number().int().positive(),
  /** `seriesCount * batteryVoltage`, V — the bank this voltage would build. */
  realisedVoltage: z.number().positive(),
  /** `|realisedVoltage - systemVoltage| / systemVoltage * 100`. */
  deviationPercent: z.number().min(0),
  /**
   * Catalogue + user rows this voltage cost, EXACT and never truncated.
   * Zero on the pre-query early return (EBATT-509 spec §2.3/§4.5) — there the
   * engine measured the window but never read the catalogue, and must not
   * imply otherwise.
   */
  droppedCount: z.number().int().min(0),
  /**
   * Distinct non-null `product_range` values among the dropped rows, capped at
   * `MAX_REPORTED_RANGES`. A SAMPLE, not a census — read `droppedCount` for the
   * count. Empty when nothing was dropped or no dropped row named a range.
   */
  ranges: z.array(z.string()),
  /**
   * User-facing prose, the single source of truth for display (§3.4 of
   * EBATT-423's spec: the engine's reason string is rendered verbatim and never
   * re-worded in a component).
   */
  reason: z.string(),
});

export type VoltageExclusion = z.infer<typeof voltageExclusionSchema>;

export const selectionResultSchema = z.object({
  recommendation: rankedBatterySchema.nullable(),
  alternatives: z.array(rankedBatterySchema),
  /**
   * Required, never optional: §6 forbids silently dropping excluded candidates,
   * and a required field means no consumer can omit it without a type error.
   * Returned in full — never truncated by `maxResults`.
   */
  excluded: z.array(excludedCandidateSchema),
  /**
   * Battery voltages ruled out by ADR-0008's window, aggregated (EBATT-509).
   *
   * `.optional()` and NOT required, for two reasons, following the precedent
   * `endVoltagePerCell` set in this same file at `:261-272`:
   *   1. Full `SelectionResult` objects are persisted to D1 as JSON by
   *      `recordDesignResult` (`phase-executors.ts:172`). Rows written before
   *      this spec have no such key, and a required field would make every one
   *      of them unparseable.
   *   2. Six existing test fixtures construct `SelectionResult` literals; a
   *      required field churns all six for no behavioural gain.
   *
   * The guarantee is carried by the ENGINE, not the type: `selectBatteries`
   * populates this on all three return paths including both early returns, and
   * EBATT-509 spec §8.2 pins each path. `excluded` stays REQUIRED — its own
   * rationale directly above is unchanged and this field does not weaken it.
   */
  voltageExclusions: z.array(voltageExclusionSchema).optional(),
  /**
   * EBATT-526: present iff the caller supplied a design-life requirement, on
   * every return path. `.optional()` for the reasons `voltageExclusions` gives
   * above, plus one: its ABSENCE is what keeps a request without a requirement
   * identical to the pre-EBATT-526 result.
   */
  designLifeAssessment: designLifeAssessmentSchema.optional(),
  metadata: selectionMetadataSchema,
});

export type SelectionResult = z.infer<typeof selectionResultSchema>;
