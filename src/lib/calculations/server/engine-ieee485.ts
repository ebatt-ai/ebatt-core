/**
 * IEEE 485-2020 Battery Sizing Calculation Engine
 *
 * Implements §6.4.2's section walk (via `walkSections`) and §6.5's signed load
 * steps, as adjudicated by `adr/ADR-015-section-method-adjudication.md`. It does
 * NOT implement the whole of Section 6: maxDOD and the Peukert correction are
 * out of scope (program item P09). The previous claim here — "implements the
 * complete Section 6 duty cycle method" — was false in both directions and is
 * retired by EBATT-437 Sprint 3.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type {
  DutyCyclePeriod,
  LoadStep,
  IEEE485Result,
  IEEE485BatteryType,
} from "../shared/types";
import {
  IEEE485_METHOD_NOTE,
  IEEE485_DESIGN_MARGIN_CLAUSE,
  IEEE485_TEMPERATURE_CLAUSE,
  marginFactorToPercent,
} from "../shared/constants-public";
import {
  isIeee485Scoped,
  outOfScopeChemistryNotes,
  clauseCite,
} from "../shared/ieee485-chemistry-scope";
import { CAPACITY_RATING_FACTORS } from "./tables/kt-factors";
import { BATTERY_SPECS, CELL_VOLTAGES } from "./tables/battery-specs";
// EBATT-461 (A01): `TEMPERATURE_CONSTANTS` is deliberately NO LONGER imported
// here — the closed form it fed is retired (ADR-017 (h.1)). The constants
// themselves stay in `battery-specs.ts`; `ieee485-pdf-claim-parity.test.ts`
// still reads them until Sprint 4a retargets it.
import {
  evaluateTemperatureCorrection,
  BELOW_TABLE_WARNING_PREFIX,
  type TemperatureCorrectionVerdict,
} from "./temperature-correction";
import { interpolateFromTable } from "./utils-math";
import {
  FLOORED_CHEMISTRIES,
  SUB_HOUR_FLOOR_NOTE,
  type FlooredKt,
} from "./tables/kt-floor-lead-acid";
import {
  resolveClassEnvelopeKt,
  resolveVlaEnvelopeKt,
  VLA_ENVELOPE_NOTE,
  ENVELOPE_BAND_MAX_MINUTES,
  CLASS_DEGRADE_NOTE,
  type EnvelopeClass,
} from "./tables/kt-class-envelope-resolve";
import type { ClassResolutionBasis } from "../shared/class-resolution";
import {
  isLongEndClamped,
  LONG_END_CLAMP_NOTE,
  type ResolvedKt,
} from "./tables/kt-long-end-clamp";
import {
  resolveDatasheetKt,
  DATASHEET_KT_NOTE,
} from "./tables/kt-datasheet-resolve";
import type { DatasheetCurve } from "./tables/kt-datasheet-derive";
import {
  NICAD_IEEE1115_KT_BASIS,
  NICAD_IEEE1115_DATASHEET_NOTE,
} from "./tables/kt-nicad-derive";
import {
  NICAD_SHORT_TIME_WARNING,
  NicadSizingInputError,
  type NicadPlateType,
} from "../shared/nicad-method";
import { resolveNicadDerating } from "./nicad/temperature";
import { buildNicadComplianceNotes } from "./nicad/notes";
import { walkSections, type ResolveTt } from "./ieee485-section-walk";
import {
  buildVoltageWindowInputs,
  hasAnyVoltageWindowInput,
  type RawVoltageWindowFields,
} from "../shared/voltage-window-inputs";
import { evaluateVoltageWindow } from "../shared/voltage-window";
import {
  chargeCompensationWarnings,
  evaluateChargeVoltageCompensation,
} from "../shared/temperature-compensation";
import {
  resolveSizingProvenance,
  type KtTier,
} from "../shared/sizing-provenance";
import {
  deriveCapacityRatingBasis,
  ktProvenanceNote,
} from "./ieee485-rating-basis";
import {
  evaluateDepthOfDischarge,
  MAX_DOD_WARNING_PREFIX,
  type DepthOfDischargeVerdict,
} from "./depth-of-discharge";
import {
  LithiumSizingInputError,
  type LithiumSizingQuery,
} from "../shared/lithium-sizing-types";
import {
  LITHIUM_DEFAULTS,
  resolveCellsInSeries,
} from "../shared/lithium-defaults";
import {
  buildLithiumEngineResult,
  type LithiumLoopAnalytics,
} from "./lithium/engine-bridge";

/**
 * The shipped catalogue Kt value, BEFORE EBATT-419's sub-hour floor.
 * (EBATT-424 A9: the annex-table attribution this comment used to carry names a
 * table that does not exist — IEEE485-SOURCES.md:39-57.)
 *
 * Kept separate from `getKtFactor` deliberately: `capNotLift` reports whether
 * its bound bit by comparing that bound against the value handed to it, so
 * `getTableKtFactor` must hand it the raw table value exactly once. Chaining
 * it onto an already-resolved Kt compares a value against itself, and the
 * `floored` flag — and with it the customer-facing disclosure — is then false
 * forever.
 */
function getTableKtFactor(
  batteryType: IEEE485BatteryType,
  durationMinutes: number,
): number {
  const table = CAPACITY_RATING_FACTORS[batteryType];
  if (!table) {
    // EBATT-432 (#715): unreachable from typed code — CAPACITY_RATING_FACTORS is
    // a TOTAL Record over IEEE485BatteryType (kt-factors.ts:12, EBATT-432
    // Sprint 3), and `noUncheckedIndexedAccess` is off, so this branch exists
    // only for the untyped JS boundary. It THROWS rather than returning 1.0:
    // `Kt` is a DIVISOR at `ieee485-section-walk.ts:90`, and 1.0 is larger than every shipped table value
    // (vrla 0.822, vla 0.833, nicad 0.88, lithium 0.96 @ 60 min), so the old
    // fallback produced the SMALLEST battery of the five — a fallback sitting at
    // the optimistic end of the range it fell back from. Never restore a numeric
    // fallback here. (Chose throw over "most conservative table value": inventing
    // a Kt for an uncatalogued chemistry would be a behaviour change dressed as a
    // guard — SPEC.md §5.0 D1.)
    throw new Error(
      `IEEE 485: no capacity rating factor table for chemistry "${batteryType}"`,
    );
  }
  return interpolateFromTable(table, durationMinutes);
}

/**
 * The ONE place a `Kt` is resolved with its disclosure flags.
 *
 * ADR-020 (m).3 adds a second flag to a value that was resolved at three sites,
 * and the doc block on `getTableKtFactor` above names the cost of missing one:
 * the flag — and with it the customer-facing disclosure — is false forever.
 * All three sites call THIS, so a fourth cannot be added without going through
 * it. `capNotLift` is still handed the RAW table value exactly once, via
 * `getTableKtFactor`.
 *
 * EBATT-447 (P26) §3.6: P25's deferred class/aggregate-seam adjudication
 * (`kt-class-envelope-resolve.ts:32-48`) is settled — the owner's ruling is
 * option (a), keep shipped behaviour.
 *
 * EBATT-452 (P23b1): the engine can now RECEIVE a construction class, defaulted
 * to `"unknown"`. Since EBATT-454 (P23b3) the calculate route resolves one for it
 * (`resolveConstructionClass`) whenever the caller sends a `batteryId`, so sizing
 * no longer strictly precedes model selection. Without a `batteryId` every call
 * still resolves the envelope's `"unknown"` branch, byte-identically to earlier
 * releases.
 *
 * EBATT-455 (P23c): a fourth, optional `curve` parameter and a new TIER 1 ahead
 * of the envelope. Since P23c wired the route (`deriveDatasheetCurve`), the
 * calculate route supplies a curve whenever the caller sends a `batteryId`; every
 * other caller omits it, byte-identically to earlier releases.
 */
function resolveKtAt(
  batteryType: IEEE485BatteryType,
  tMinutes: number,
  cls: EnvelopeClass = "unknown",
  curve?: DatasheetCurve,
): ResolvedKt & { ktSource: KtSource } {
  const tableKt = getTableKtFactor(batteryType, tMinutes);
  const longEndClamped = isLongEndClamped(batteryType, tMinutes);

  // TIER 1 (EBATT-455/P23c) — the product's OWN measured datasheet curve,
  // consulted only inside its measured span: a `clamped-*` basis holds an
  // endpoint value flat, which is not an observation at this duration,
  // whereas the envelope below IS derived from measured catalogue data at
  // every duration it covers (SPEC §2.4). `capNotLift` is preserved here too
  // — a bound may only LOWER Kt — and the source is claimed as "datasheet"
  // only when that bound actually bit; otherwise the shipped table already
  // governed, so `ktSource` says "table", not "datasheet".
  if (curve !== undefined) {
    const ds = resolveDatasheetKt(curve, tMinutes);
    if (ds.basis === "measured") {
      const capped = capNotLift(ds.kt, tableKt);
      return {
        ...capped,
        longEndClamped,
        ktSource: capped.floored ? "datasheet" : "table",
      };
    }
  }

  // EBATT-448 (P27): the band widens from [5,60) to [5,480]. Below 60 minutes,
  // WHEN `cls` resolves through the envelope's `"unknown"` aggregate branch — as
  // it does for every caller today (EBATT-452/P23b1 added the parameter; nothing
  // supplies a real class until P23b3) — this remains the no-op EBATT-447 proved
  // (max |Δ| = 0 over (0,60)). That equivalence is a property of the AGGREGATE
  // RESOLUTION, not of the band: a matched class cell returns its own bound and
  // bypasses monotone repair, so a supplied class breaks it (EBATT-453/P23b2).
  // From 60 to 480 the envelope is STRICTLY below the shipped table at every
  // duration (SPEC §3.1), so `capNotLift` fires and every VRLA pin in that band
  // moves.
  //
  // The bound is inclusive of 480 and that costs nothing: the envelope's 480
  // anchor is 1.0000 by construction and the shipped table is 1.0 there too, so
  // `capNotLift`'s STRICT `<` returns the table value with `floored: false`.
  // That is why the 120 Ah production pin and the floor-notice guard's negative
  // leg both survive (SPEC §3.4). Past 480 the envelope never applies —
  // ADR-020 (m).2 — and P22's long-end clamp governs unchanged.
  //
  // `monotone: true` is mandatory, unchanged from EBATT-447: the RAW aggregate
  // is non-monotone at 10->15 and 45->60 and would RAISE Kt. Kt is a divisor
  // (`ieee485-section-walk.ts:90`), so that would LOWER required capacity.
  const enveloped =
    (FLOORED_CHEMISTRIES as readonly IEEE485BatteryType[]).includes(batteryType) &&
    tMinutes <= ENVELOPE_BAND_MAX_MINUTES;

  // EBATT-448 Sprint 3 (DP-66): outside the band the engine returns the shipped
  // table value with `floored: false`. This is byte-identical to what the retired
  // `applySubHourFloor` returned on both reachable non-enveloped cases — an
  // unfloored chemistry short-circuits on its `if (!floor)` guard, and `vrla`
  // past 480 returns on its `durationMinutes >= SUB_HOUR_BOUNDARY_MINUTES`
  // guard, before the floor table is read. The substitution therefore moves
  // no number, which is why it is separable from the Sprint 1 arithmetic
  // commit.
  // EBATT-804 Sprint 4: `vla` is now in `FLOORED_CHEMISTRIES` and must resolve
  // its OWN OPzS envelope, never the VRLA-derived aggregate curve (ADR-016
  // ruling (l.iii)). The two resolvers are separate so `resolveVlaEnvelopeKt`
  // can never read `AGGREGATE_CONSERVATIVE_CURVE`; the class stays numerically
  // inert for `vla` (the route can resolve "OPzS" from a `batteryId`, but each
  // OPzS cell's bound equals `VLA_CONSERVATIVE_CURVE` at that duration).
  const resolved: FlooredKt = enveloped
    ? capNotLift(
        (batteryType === "vla"
          ? resolveVlaEnvelopeKt(cls, tMinutes, { monotone: true })
          : resolveClassEnvelopeKt(cls, tMinutes, { monotone: true })
        ).kt,
        tableKt,
      )
    : { kt: tableKt, floored: false };

  return {
    ...resolved,
    longEndClamped,
    ktSource: resolved.floored ? "envelope" : "table",
  };
}

/**
 * EBATT-455 (P23c) §4.1 — engine-internal only; NOT exported. Which tier's
 * bound actually governed a resolved `Kt`. P24 owns the customer-facing
 * typed provenance label on the result surface (SPEC §2.3); this is the
 * engine's own gate for which note-channel disclosure is true.
 */
type KtSource = "datasheet" | "envelope" | "table";

/**
 * D5 cap-not-lift, preserved from `applySubHourFloor`'s D5 rule in
 * `kt-floor-lead-acid.ts` (search: `D5: a cap, never a lift`): a bound may
 * only LOWER Kt. If the table value is already below the bound, the bound
 * must not raise it back up and thereby REDUCE required capacity.
 */
function capNotLift(boundKt: number, tableKt: number): FlooredKt {
  return boundKt < tableKt
    ? { kt: boundKt, floored: true }
    : { kt: tableKt, floored: false };
}

/**
 * Get Capacity Rating Factor (Kt) for a given battery type and discharge duration.
 * Uses logarithmic interpolation between table values per IEEE 485 recommendation.
 *
 * EBATT-419: the returned factor may be capped by the provisional sub-hour
 * VRLA conservative envelope bound, resolved via `resolveKtAt`. Callers
 * needing the raw table value use `getTableKtFactor`; callers needing to know
 * whether the bound bit read `resolveKtAt`'s `floored` flag.
 */
export function getKtFactor(
  batteryType: IEEE485BatteryType,
  durationMinutes: number,
  cls?: EnvelopeClass,
  curve?: DatasheetCurve,
): number {
  return resolveKtAt(batteryType, durationMinutes, cls, curve).kt;
}

/**
 * Calculate temperature correction factor per IEEE 485-2020 §6.3.2.
 *
 * EBATT-461 (A01) / ADR-017 (h.1): the closed form this replaced
 * (`1 / (1 - 0.01 * (25 - T))`) did not reproduce Table 1 and returned LESS
 * than the normative factor at every point in [4.4, 25). Signature preserved
 * deliberately — callers needing the basis or the clamp flag read
 * `evaluateTemperatureCorrection` directly; `generateComplianceNotes` receives
 * the verdict from the sizing site instead, so the factor and its attribution
 * derive from a single evaluation.
 */
export function getTemperatureFactor(temperature: number): number {
  return evaluateTemperatureCorrection(temperature).factor;
}

/**
 * Convert AC load to equivalent DC current.
 */
export function convertLoadToDCCurrent(
  load: LoadStep,
  systemVoltage: number,
): number {
  if (load.type === "dc") {
    return (load.power * 1000) / systemVoltage;
  }
  const realPower = load.power * load.powerFactor;
  return (realPower * 1000) / (systemVoltage * load.inverterEfficiency);
}

/**
 * Build duty cycle periods from load profile.
 */
export function buildDutyCyclePeriods(
  loads: LoadStep[],
  batteryType: IEEE485BatteryType,
  systemVoltage: number,
  cls?: EnvelopeClass,
  /**
   * EBATT-455 (P23c). Optional and last, so every existing caller (and every
   * existing test) is byte-identical. Threaded straight through to
   * `resolveKtAt` below.
   */
  datasheetCurve?: DatasheetCurve,
): { periods: DutyCyclePeriod[]; totalDuration: number } {
  const dcLoads = loads.map((load) => ({
    ...load,
    dcCurrent: convertLoadToDCCurrent(load, systemVoltage),
  }));

  const timePoints = new Set<number>();
  timePoints.add(0);
  dcLoads.forEach((load) => {
    timePoints.add(load.startTime);
    timePoints.add(load.endTime);
  });
  const sortedTimes = Array.from(timePoints).sort((a, b) => a - b);
  const totalDuration = Math.max(...dcLoads.map((l) => l.endTime));

  const periods: DutyCyclePeriod[] = [];
  let previousLoad = 0;

  for (let i = 0; i < sortedTimes.length - 1; i++) {
    const periodStart = sortedTimes[i];
    const periodEnd = sortedTimes[i + 1];

    let currentLoad = 0;
    const activeLoads: string[] = [];
    dcLoads.forEach((load) => {
      if (periodStart >= load.startTime && periodStart < load.endTime) {
        currentLoad += load.dcCurrent;
        activeLoads.push(load.description || `Load ${load.id}`);
      }
    });

    const loadChange = currentLoad - previousLoad;
    // EBATT-437 Sprint 3: `timeToEnd`, `Kt` and `ktFloorApplied` are now
    // PLACEHOLDERS. Kt is resolved per `(period, section)` pair by
    // `calculateCellSizeContributions`, which overwrites all three with the
    // values scoped to the governing section `S*`. They are still emitted here
    // so `DutyCyclePeriod` stays total at construction.
    const timeToEnd = totalDuration - periodStart;
    // EBATT-419: one Kt resolution per period, against the RAW table value.
    // Never resolve against an already-resolved `getKtFactor(...)` output —
    // see `getTableKtFactor`.
    const { kt: Kt, floored, longEndClamped } = resolveKtAt(
      batteryType,
      timeToEnd,
      cls,
      datasheetCurve,
    );

    periods.push({
      periodNumber: i + 1,
      startTime: periodStart,
      endTime: periodEnd,
      duration: periodEnd - periodStart,
      loadAtStart: previousLoad,
      loadAtEnd: currentLoad,
      loadChange,
      timeToEnd,
      Kt,
      cellSizeContribution: 0,
      cumulativeCellSize: 0,
      activeLoads,
      ktFloorApplied: floored,
      ktLongEndClampApplied: longEndClamped,
    });

    previousLoad = currentLoad;
  }

  return { periods, totalDuration };
}

/**
 * Size the duty cycle by IEEE 485-2020 §6.4.2's SECTION method and populate each
 * period's presentation fields relative to the governing section `S*`.
 *
 * EBATT-437 Sprint 3 (`#697`, adjudicated by ADR-015). This replaced a single
 * running accumulator that (i) measured every period's `t` to the end of the
 * whole duty cycle and (ii) zeroed every negative load step. Both are §6
 * violations, and together they made a decreasing profile size on its first
 * period alone. `walkSections` re-evaluates every period `P ≤ S` at
 * `t = end(S) − start(P)` and takes `F = max over S`, not a prefix sum.
 *
 * `worstCasePeriod` is returned as `S*`, a COUNT of periods (ADR-015 `:713`),
 * not a period ordinal — the period `worstCaseKt` is read from is reported
 * separately as `worstCaseKtPeriod`.
 *
 * MUTATES `periods` in place. Pre-existing contract; the single call site
 * relies on it.
 */
export function calculateCellSizeContributions(
  periods: DutyCyclePeriod[],
  batteryType: IEEE485BatteryType,
  cls?: EnvelopeClass,
  /**
   * EBATT-455 (P23c). Optional and last, so every existing caller (and every
   * existing test) is byte-identical. Threaded straight through to
   * `resolveKtAt` below.
   */
  datasheetCurve?: DatasheetCurve,
  /**
   * EBATT-964 Sprint 3: optional per-period NiCd temperature multiplier, passed
   * straight to `walkSections`. Optional and last so every existing caller is
   * byte-compatible. When present the governing section is chosen by its
   * derated sum F_T, `cellSizeContribution` and `maxCumulativeCellSize` keep
   * their F_0 (undated) meaning, and `deratedCellSize` (F_T) is returned beside
   * them. Absent: the return object keeps exactly its pre-Sprint-3 two keys.
   */
  resolveTt?: ResolveTt,
): {
  maxCumulativeCellSize: number;
  worstCasePeriod: number;
  deratedCellSize?: number;
} {
  // ADR-015 (f.v): key the resolution on the SECTION-SCOPED `t`, through the
  // same accessor pair the engine already uses. The raw table value is handed
  // to `resolveKtAt` exactly once per resolution — chaining it onto an
  // already-resolved Kt compares a value against itself and makes `floored`
  // false forever (see `getTableKtFactor`'s doc block).
  const walk = walkSections(
    periods,
    (tMinutes) => resolveKtAt(batteryType, tMinutes, cls, datasheetCurve),
    resolveTt,
  );

  const governing = walk.candidates[walk.governingSection - 1];
  let cumulative = 0;

  periods.forEach((period) => {
    const term = governing?.terms.find(
      (t) => t.periodNumber === period.periodNumber,
    );
    if (!term) {
      // Outside `S*`: no cumulative value exists in the governing section.
      // Sprint 4 renders these `—`, never `0.00` (ADR-015 D2) — a `0.00`
      // reads as "this period contributes nothing", which is a different
      // claim from "this period is not in the section that sized the battery".
      period.timeToEnd = 0;
      period.Kt = 0;
      period.cellSizeContribution = 0;
      period.cumulativeCellSize = 0;
      period.ktFloorApplied = false;
      period.ktLongEndClampApplied = false;
      return;
    }
    period.timeToEnd = term.tMinutes;
    period.Kt = term.Kt;
    // SIGNED. Never `Math.abs`, never a `> 0` guard — zeroing a negative step
    // is exactly the violation ADR-015 (f.ii) rules against.
    //
    // EBATT-964 Sprint 3: with a Tt resolver the period-contribution fields
    // keep today's meaning (F_0, the undated term) and the derated term F_T is
    // returned separately as `deratedCellSize`. `Tt` is written onto the period
    // only on the resolver path, so the no-resolver 14-key pin never moves.
    const contribution = resolveTt
      ? (term.ratedTermAh ?? term.termAh)
      : term.termAh;
    period.cellSizeContribution = contribution;
    cumulative += contribution;
    period.cumulativeCellSize = cumulative;
    period.ktFloorApplied = term.ktFloorApplied;
    period.ktLongEndClampApplied = term.ktLongEndClampApplied;
    if (resolveTt && typeof term.Tt === "number") {
      period.Tt = term.Tt;
    }
  });

  return {
    maxCumulativeCellSize: walk.ratedAh ?? walk.uncorrectedAh,
    worstCasePeriod: walk.governingSection,
    ...(resolveTt ? { deratedCellSize: walk.uncorrectedAh } : {}),
  };
}

/**
 * Calculate load analysis metrics.
 */
export function calculateLoadAnalytics(
  periods: DutyCyclePeriod[],
  totalDuration: number,
): {
  peakCurrent: number;
  avgCurrent: number;
  peakToAverageRatio: number;
  totalDurationHours: number;
} {
  const peakCurrent = Math.max(
    ...periods.map((p) => Math.max(p.loadAtStart, p.loadAtEnd)),
  );

  const avgCurrent =
    totalDuration > 0
      ? periods.reduce((sum, p) => sum + p.loadAtEnd * p.duration, 0) /
        totalDuration
      : 0;

  const peakToAverageRatio = avgCurrent > 0 ? peakCurrent / avgCurrent : 1;
  const totalDurationHours = totalDuration / 60;

  return { peakCurrent, avgCurrent, peakToAverageRatio, totalDurationHours };
}

/**
 * Generate IEEE 485-2020 compliant warnings and compliance notes.
 */
export function generateComplianceNotes(
  peakToAverageRatio: number,
  temperature: number,
  designMargin: number,
  temperatureFactor: number,
  batteryType: IEEE485BatteryType,
  /**
   * EBATT-419: append the sub-hour floor disclosure only when the floor
   * actually bit. Appended last, after the existing three notes and the
   * conditional temperature note, so existing note ordering is unchanged.
   *
   * EBATT-455 (P23c): renamed from `subHourFloorApplied`. Position, type and
   * every existing caller's selected arm are unchanged — this now means
   * specifically "the CLASS ENVELOPE governed", which is exactly what it
   * meant before a second tier could ever bit a bound. See `datasheetGoverned`
   * below for the new tier's own gate.
   */
  envelopeGoverned: boolean,
  /**
   * EBATT-445: append the long-end clamp disclosure only when the clamp
   * governed. Appended LAST, after the sub-hour disclosure, so every existing
   * note's position is unchanged. Both can fire on one duty cycle — a long
   * cycle whose governing section also contains a short-keyed period.
   */
  longEndClampApplied: boolean,
  /**
   * EBATT-454 (P23b3): append the class-degrade disclosure only when the
   * route's class resolution actually degraded. Appended LAST, after the
   * long-end clamp, so no existing note's position moves. Defaults to
   * "no-model" so all five non-route callers of the engine — and every
   * existing test — are byte-identical.
   */
  constructionClassBasis: ClassResolutionBasis = "no-model",
  /**
   * EBATT-455 (P23c): append the datasheet disclosure only when the
   * product's own datasheet curve governed. Optional and defaulted to
   * `false`, so every existing caller — none of which can produce a
   * datasheet-governed result yet — is byte-identical.
   */
  datasheetGoverned: boolean = false,
  /**
   * EBATT-457 (P09) / ADR-018 (b.11) carve-out: a validation WARNING only,
   * never a sizing input. Optional and defaulted, so every existing caller
   * is byte-identical.
   */
  dod?: DepthOfDischargeVerdict,
  /**
   * EBATT-461 (A01) / ADR-018 (k): append the below-table disclosure only when
   * the clamp governed. Optional and defaulted, so every existing caller — and
   * every existing test — is byte-identical.
   */
  temperatureVerdict?: TemperatureCorrectionVerdict,
  /**
   * EBATT-782 (#714): `sourceAt(p)` for every period of the governing section, the
   * same array `deriveCapacityRatingBasis` reads. Defaulted to `[]`, which names the
   * table (the `sizingProvenance` fallback), for callers that size nothing.
   */
  governingTiers: readonly KtTier[] = [],
  /**
   * EBATT-964 Sprint 5: the NiCd note block (`server/nicad/notes.ts`, spec §4.7).
   * When present it is pushed and the method/Kt/margin/temperature pushes below
   * are skipped, so a NiCd result prints the IEEE 1115 block instead of the
   * out-of-scope pair. Optional and last: every non-NiCd caller and every existing
   * test stays byte-identical. The envelope, datasheet, long-end-clamp and
   * class-degrade pushes after it still run.
   */
  nicadNotes?: readonly string[],
): { warnings: string[]; complianceNotes: string[] } {
  const warnings: string[] = [];
  const complianceNotes: string[] = [];
  const batterySpec = BATTERY_SPECS[batteryType];

  if (peakToAverageRatio > 2.5) {
    warnings.push(
      `High peak-to-average ratio (${peakToAverageRatio.toFixed(2)}) may require surge capacity verification.`,
    );
  }

  if (temperature < 0) {
    warnings.push(
      `Sub-zero temperature (${temperature}\u00B0C) requires cold-weather battery derating.`,
    );
  }

  // EBATT-457 (P09) / ADR-018 (b.11): strictly greater-than (equality does
  // not warn), no IEEE clause or Peukert term (ADR-018 `:369-396`). Appended
  // LAST, after the two pushes above, so no existing pin's ordering moves.
  if (dod?.exceedsRated) {
    warnings.push(
      `${MAX_DOD_WARNING_PREFIX} for ${batterySpec.name} (achieved ${(dod.achievedDod * 100).toFixed(1)}%, rated ${(dod.ratedMaxDod * 100).toFixed(1)}%).`,
    );
  }

  // EBATT-461 (A01) / ADR-018 (k), owner 2026-09-02. Appended LAST, after the
  // maxDOD push, so no existing pin's ordering moves. The value is NOT from
  // the standard, so this string must not claim it is: it names the limit and
  // the deferral, and carries no "§6.3.2" attribution.
  if (temperatureVerdict?.outsideStandard) {
    warnings.push(
      `${BELOW_TABLE_WARNING_PREFIX} — the correction factor is held at ` +
        `${temperatureVerdict.factor.toFixed(3)} and is not an IEEE 485 value. ` +
        `The standard defers below-range temperatures to the battery manufacturer; ` +
        `consult the manufacturer for the specific battery.`,
    );
  }

  // EBATT-763 (#924) / ADR-016 (j.ii) (adr/ADR-016-capacity-rating-factor-kt.md:748):
  // lithium and nicad may carry NO IEEE 485 attribution, so their method note and
  // Kt note are replaced by the chemistry's own basis and the margin and
  // temperature notes drop their clause cites. A SCOPE branch, not the retracted
  // A4: no arm names an annex table. The envelope and datasheet arms cannot fire
  // for these two chemistries (envelope: vrla and vla; datasheet: vrla and vla).
  //
  // EBATT-964 Sprint 5: a NiCd result carries its own §4.7 block instead of the
  // out-of-scope pair, so the four pushes below are skipped when `nicadNotes` is
  // present. The envelope/datasheet/long-end/class-degrade pushes after it still
  // run, so the engine keeps appending `NICAD_IEEE1115_DATASHEET_NOTE`.
  if (nicadNotes) {
    complianceNotes.push(...nicadNotes);
  } else {
    const scoped = isIeee485Scoped(batteryType);
    // EBATT-424 §3.3: describes the method that was run. "Sized per …" asserted
    // conformance, which this engine cannot substantiate (two confirmed §6
    // violations, IEEE485-SOURCES.md); the attribution itself is correct.
    if (scoped) {
      complianceNotes.push(IEEE485_METHOD_NOTE);
    } else if (batteryType === "nicad" && datasheetGoverned) {
      // EBATT-946 S3: a datasheet-governed NiCd states its IEEE 1115-2025 basis in
      // place of the generic "not implemented yet" pair. A table-governed NiCd keeps
      // the pair byte-identically.
      complianceNotes.push(NICAD_IEEE1115_KT_BASIS);
    } else {
      complianceNotes.push(...outOfScopeChemistryNotes(batteryType));
    }
    // EBATT-782 (#714, ruling F; ADR-016 (j.ii)): one note naming exactly the tiers that
    // produced the governing section's Kt values: the generic table, the class envelope or
    // the product's own curve. It replaces the EBATT-424 catalogue attribution, which was
    // false on the table arm. Position 2 and the arity are unchanged (A7). The two
    // disclosures below keep their own gates; `envelopeGoverned` and `datasheetGoverned`
    // equal `governingTiers.includes(tier)` (SPEC §2).
    if (scoped) {
      complianceNotes.push(ktProvenanceNote(batterySpec.name, governingTiers));
    }
    complianceNotes.push(
      `Design margin of ${marginFactorToPercent(designMargin)}% applied${clauseCite(scoped, IEEE485_DESIGN_MARGIN_CLAUSE)}.`,
    );
    // EBATT-461 (A01) / ADR-018 (k): additionally gated on `!outsideStandard`.
    // Below 4.4 °C the factor is a clamp, not a table read, so attributing it to
    // §6.3.2 would assert a provenance the value does not have — the claim/effect
    // breach class EBATT-424 and EBATT-457 exist to prevent. The below-table
    // warning above carries the disclosure instead.
    if (temperature !== 25 && !temperatureVerdict?.outsideStandard) {
      complianceNotes.push(
        `Temperature correction factor ${temperatureFactor.toFixed(3)} applied${clauseCite(scoped, IEEE485_TEMPERATURE_CLAUSE)}.`,
      );
    }
  }
  // EBATT-455 (P23c): gated on `envelopeGoverned` specifically (renamed from
  // `subHourFloorApplied`) so a datasheet-governed period never emits the
  // envelope's note. `DATASHEET_KT_NOTE` is inserted immediately after, and
  // before `LONG_END_CLAMP_NOTE` below — the two are mutually exclusive per
  // period but both can appear on one multi-period cycle.
  // EBATT-804 Sprint 4: the note is chemistry-worded — a VLA period resolved the
  // OPzS/VLA envelope, never the VRLA-derived aggregate, so it must never carry
  // the VRLA-worded `SUB_HOUR_FLOOR_NOTE` (Claim <-> Effect).
  if (envelopeGoverned) {
    complianceNotes.push(
      batteryType === "vla" ? VLA_ENVELOPE_NOTE : SUB_HOUR_FLOOR_NOTE,
    );
  }
  if (datasheetGoverned) {
    complianceNotes.push(
      batteryType === "nicad" ? NICAD_IEEE1115_DATASHEET_NOTE : DATASHEET_KT_NOTE,
    );
  }
  // EBATT-445 / ADR-020 (m).3: appended LAST, so no existing note's position
  // moves. Both disclosures can fire on one duty cycle.
  if (longEndClampApplied) {
    complianceNotes.push(LONG_END_CLAMP_NOTE);
  }
  // EBATT-454 (P23b3): appended LAST, after the long-end clamp, so no existing
  // note's position moves. Only the degrade is disclosed — "inferred" is the
  // success case and "no-model" is the majority flow (SPEC §5 Sprint 3).
  //
  // Sprint 3 review (2026-08-31, claim <-> effect parity): the note text
  // asserts the aggregate envelope resolved Kt, which is only true while the
  // envelope actually governed. `FLOORED_CHEMISTRIES` (kt-floor-lead-acid.ts)
  // is `["vrla","vla"]` and the envelope band tops out at
  // `ENVELOPE_BAND_MAX_MINUTES`, so for every other chemistry, and for VRLA/VLA
  // past that band, `resolveKtAt` never calls an envelope resolver at all
  // — the shipped catalogue table governs instead. `envelopeGoverned` is
  // exactly that "the envelope bound bit" (the same flag `SUB_HOUR_FLOOR_NOTE`
  // gates on, above), so it is also the correct gate for this claim.
  //
  // EBATT-455 (P23c): renamed from `subHourFloorApplied`, same gate — a
  // datasheet-governed period must NOT satisfy this condition, since the
  // aggregate envelope did not resolve its Kt.
  //
  // EBATT-804 Sprint 4 (amendment 8): additionally gated on
  // `batteryType !== "vla"`. A VLA envelope resolution is class-inert by
  // construction (`resolveVlaEnvelopeKt` reads a class cell only for "OPzS",
  // whose bounds equal the VLA curve's), so this note's "across all
  // catalogue construction classes" claim would be false for a VLA call.
  if (
    batteryType !== "vla" &&
    constructionClassBasis === "degraded-no-match" &&
    envelopeGoverned
  ) {
    complianceNotes.push(CLASS_DEGRADE_NOTE);
  }

  return { warnings, complianceNotes };
}

/**
 * Main IEEE 485-2020 battery sizing calculation.
 *
 * Sizes by §6.4.2's section method with §6.5's signed load steps (ADR-015);
 * maxDOD and Peukert are NOT implemented (P09). The retired claim here said
 * "the complete Section 6 duty cycle method" — see the file header.
 */
export function calculateIEEE485BatterySize(
  loads: LoadStep[],
  batteryType: IEEE485BatteryType,
  temperature: number,
  designMargin: number,
  systemVoltage: number,
  /**
   * #638: optional caller override for the chemistry's aging factor. Omitted
   * (the default) reproduces the previous behaviour exactly, so the five
   * existing call sites are unaffected. Range validation lives at the entry
   * boundaries — `ieee485InputSchema` and the `calculateIEEE485` tool schema
   * both pin 1.0–2.0 — because this engine has no error channel.
   */
  agingFactorOverride?: number,
  /**
   * EBATT-441. Omitted, or an object with all four voltage fields undefined,
   * reproduces pre-EBATT-441 behaviour exactly.
   *
   * PRECONDITION: these values have already passed
   * `checkVoltageInputsAdmissible` (the `ieee485InputSchema` superRefine does
   * this for the public route). The engine has NO error channel (see this
   * file's header), so it cannot reject; a caller that forwards unvalidated
   * voltages will get a warn-tier verdict for a value the reject tier would
   * have refused. Only `route.ts` forwards this today.
   */
  voltageInputs?: RawVoltageWindowFields,
  /**
   * EBATT-452 (P23b1). Omitted resolves the envelope's aggregate `"unknown"`
   * branch, byte-identically to releases before EBATT-454. The calculate route
   * supplies a class resolved by `resolveConstructionClass` whenever the caller
   * sends a `batteryId`; the four non-route production callers still omit it.
   */
  constructionClass?: EnvelopeClass,
  /**
   * EBATT-454 (P23b3). How the class at the 8th parameter was arrived at, so
   * the engine can disclose a degrade. Optional and defaulted — the four
   * non-route production callers (calculation-tools.ts, step-executors.ts,
   * design-engine.ts, phase-executors.ts) supply neither this nor the class,
   * and stay byte-identical.
   */
  constructionClassBasis: ClassResolutionBasis = "no-model",
  /**
   * EBATT-455 (P23c). Omitted reproduces pre-EBATT-455 behaviour exactly:
   * `resolveKtAt`'s tier-1 datasheet check short-circuits on
   * `curve !== undefined`, so no period can take the datasheet tier. The
   * calculate route supplies a curve (`deriveDatasheetCurve`) whenever the
   * caller sends a `batteryId`; every other caller omits it.
   */
  datasheetCurve?: DatasheetCurve,
  /**
   * ADR-077 / LFP-1 (EBATT-912). Omitted reproduces every non-lithium result
   * byte-identically, and a lithium call without it still sizes through L1's
   * defaults. For `batteryType === "lithium"` the function returns before the
   * section method (SPEC §4.3/§5 Sprint 3); every other chemistry ignores it.
   */
  lithiumQuery?: LithiumSizingQuery,
  /**
   * EBATT-964 Sprint 5. The NiCd plate type resolved by the route from the loaded
   * battery row (`resolveNicadPlateType`). Optional and last, defaulted to
   * `"unknown"`, so every existing caller is byte-compatible and the AI tool and
   * workflow step (which pass no plate type) size on the most cautious pocket
   * curve. Non-NiCd calls never read it.
   */
  nicadPlateType: NicadPlateType = "unknown",
): IEEE485Result | null {
  if (loads.length === 0) return null;

  const batterySpec = BATTERY_SPECS[batteryType];
  const temp = temperature ?? 25;
  const margin = designMargin ?? 1.15;
  const voltage = systemVoltage ?? 48;

  if (batteryType === "lithium") {
    const cells = resolveCellsInSeries(voltage, lithiumQuery?.cellsInSeries);
    const ahVoltage = cells * LITHIUM_DEFAULTS.nominalCellVoltage;
    const minV = voltageInputs?.minOperatingVoltage;
    const drop = voltageInputs?.cableVoltageDrop ?? 0;
    if (minV !== undefined && minV - drop <= 0) {
      throw new LithiumSizingInputError(
        "minOperatingVoltage less cableVoltageDrop must be positive",
      );
    }
    const currentVoltage = minV === undefined ? ahVoltage : minV - drop;
    const ahBuild = buildDutyCyclePeriods(loads, "lithium", ahVoltage);
    const currentBuild =
      currentVoltage === ahVoltage
        ? ahBuild
        : buildDutyCyclePeriods(loads, "lithium", currentVoltage);
    const analytics: LithiumLoopAnalytics = calculateLoadAnalytics(
      currentBuild.periods,
      currentBuild.totalDuration,
    );
    const built = buildLithiumEngineResult({
      ahPeriods: ahBuild.periods,
      currentPeriods: currentBuild.periods,
      analytics,
      cellsInSeries: cells,
      systemVoltage: voltage,
      temperatureC: temp,
      designMargin: margin,
      designMarginSource: lithiumQuery?.designMarginSource ?? "entered",
      agingFactorOverride,
      minOperatingVoltage: minV,
      maxChargeVoltage: voltageInputs?.maxChargeVoltage,
      cableVoltageDrop: drop,
      query: lithiumQuery,
    });
    const headline = built.lithiumSizing.headlineAh;
    return {
      uncorrectedCellSize: 0,
      temperatureFactor: 1,
      designMargin: margin,
      agingFactor: 1,
      requiredCellCapacity: headline,
      cellsInSeries: cells,
      stringCapacity: headline,
      energyCapacity: Math.round((headline * voltage) / 100) / 10,
      periods: built.periods,
      worstCasePeriod: 0,
      maxCumulativeCellSize: 0,
      warnings: [...built.lithiumSizing.warnings],
      complianceNotes: [],
      totalDurationHours: analytics.totalDurationHours,
      peakCurrent: analytics.peakCurrent,
      avgCurrent: analytics.avgCurrent,
      peakToAverageRatio: analytics.peakToAverageRatio,
      worstCaseKt: 1,
      worstCaseKtPeriod: 0,
      effectiveEfficiency: 1,
      tempMarginAdjustment: 1,
      subHourFloorApplied: false,
      longEndClampApplied: false,
      constructionClassBasis: "no-model",
      sizingProvenance: "out-of-scope-chemistry",
      lithiumSizing: built.lithiumSizing,
    };
  }

  const { periods: builtPeriods, totalDuration } = buildDutyCyclePeriods(
    loads,
    batteryType,
    voltage,
    constructionClass,
    datasheetCurve,
  );

  // EBATT-BUGFIX-3021 (#3021): the peak current is a SIZING INPUT on the
  // lithium path (ADR-077), so the one analytics call moves above
  // `requiredCellCapacity`. It reads only `loadAtStart` / `loadAtEnd` /
  // `duration`, none of which the section walk below mutates, so its values
  // (and the peak-to-average warning) are identical at this earlier point.
  const loadAnalytics = calculateLoadAnalytics(builtPeriods, totalDuration);

  // EBATT-964 Sprint 5: the NiCd derating resolver is resolved ONCE, before any
  // walk. It throws the two refusals and the non-finite refusal; every non-NiCd
  // call never evaluates it. At and above 20 °C it is `undefined`, so the NiCd
  // arithmetic below is the plain walk.
  const nicadDerating =
    batteryType === "nicad"
      ? resolveNicadDerating(temp, nicadPlateType)
      : undefined;

  // EBATT-964 Sprint 5 / spec §2.5: `calculateCellSizeContributions` MUTATES the
  // period array it is given, so each walk runs on its own copy and `periods` is
  // reassigned to the array of the walk that actually sized the battery. Every
  // downstream read (`sourceAt`, `governingTiers`, `longEndClampApplied`, DOD,
  // notes, the returned result) then sees the winning walk's section-scoped
  // periods.
  let periods: DutyCyclePeriod[];
  let maxCumulativeCellSize: number;
  let worstCasePeriod: number;
  let deratedCellSize: number | undefined;
  let nicadHeldAt20 = false;

  if (nicadDerating) {
    const deratedPeriods = builtPeriods.map((p) => ({ ...p }));
    const derated = calculateCellSizeContributions(
      deratedPeriods,
      batteryType,
      constructionClass,
      datasheetCurve,
      nicadDerating.resolveTt,
    );
    // F_0: the governing section's sum before Tt. A non-positive or non-finite
    // section sum is not a battery; refuse rather than return a number.
    const f0 = derated.maxCumulativeCellSize;
    if (!Number.isFinite(f0) || f0 <= 0) {
      throw new NicadSizingInputError(
        "NiCd sizing needs a positive finite section sum; check the duty cycle.",
      );
    }
    const fT = derated.deratedCellSize ?? f0;
    const plainPeriods = builtPeriods.map((p) => ({ ...p }));
    const plain = calculateCellSizeContributions(
      plainPeriods,
      batteryType,
      constructionClass,
      datasheetCurve,
    );
    // §2.5 item 5: cold cannot add capacity. When the derated sum is below the
    // plain 20 °C sum, use the plain walk WHOLE — its section, its periods with
    // no Tt on any of them, F_20 as the size and temperatureFactor 1.
    if (fT < plain.maxCumulativeCellSize) {
      periods = plainPeriods;
      maxCumulativeCellSize = plain.maxCumulativeCellSize;
      worstCasePeriod = plain.worstCasePeriod;
      nicadHeldAt20 = true;
    } else {
      periods = deratedPeriods;
      maxCumulativeCellSize = f0;
      worstCasePeriod = derated.worstCasePeriod;
      deratedCellSize = fT;
    }
  } else {
    const plain = calculateCellSizeContributions(
      builtPeriods,
      batteryType,
      constructionClass,
      datasheetCurve,
    );
    periods = builtPeriods;
    maxCumulativeCellSize = plain.maxCumulativeCellSize;
    worstCasePeriod = plain.worstCasePeriod;
  }

  // EBATT-455 (P23c) / SPEC §2.3: split "some bound bit" into "which tier's
  // bound bit", through the SAME chokepoint (`resolveKtAt`) rather than a new
  // field on `DutyCyclePeriod`. MUST run after `calculateCellSizeContributions`
  // above: that call overwrites `period.timeToEnd` and `period.ktFloorApplied`
  // with SECTION-SCOPED values (and zeroes both for periods outside `S*`), so
  // resolving against the pre-walk `timeToEnd` would classify a duration that
  // did not size the battery. `&&` short-circuits before `sourceAt` runs for
  // any period with `ktFloorApplied === false` (including every zeroed
  // outside-`S*` period), so this never re-resolves at `timeToEnd === 0`.
  const sourceAt = (p: DutyCyclePeriod) =>
    resolveKtAt(batteryType, p.timeToEnd, constructionClass, datasheetCurve)
      .ktSource;
  const envelopeGoverned = periods.some(
    (p) => p.ktFloorApplied && sourceAt(p) === "envelope",
  );
  const datasheetGoverned = periods.some(
    (p) => p.ktFloorApplied && sourceAt(p) === "datasheet",
  );
  // EBATT-986 (#3251): this flag reports the envelope tier only; a
  // datasheet-governed period sets `datasheetKtApplied`. The pre-EBATT-986
  // any-bound rollup is recoverable as
  // `subHourFloorApplied || datasheetKtApplied === true`.
  const subHourFloorApplied = envelopeGoverned;
  // EBATT-782: the governing section's tiers, read once. The Kt note and
  // `capacityRatingBasis` both take this array; inside `S*` `timeToEnd > 0`.
  const governingTiers = periods.slice(0, worstCasePeriod).map(sourceAt);

  // EBATT-445 / ADR-020 (m).3: disclose the long-end hold whenever it governed.
  // `periods.some(predicate)` AFTER the walk has rescoped them to `S*` — never
  // "the clamp applied on some (P, S) pair" (SPEC §2.7).
  const longEndClampApplied = periods.some((p) => p.ktLongEndClampApplied);

  const uncorrectedCellSize = maxCumulativeCellSize;
  // EBATT-461 (A01): evaluated ONCE and both values derived from the same
  // verdict — the multiply below and the §6.3.2 note/below-table warning in
  // `generateComplianceNotes` must not be able to disagree about which rule
  // produced this factor. `getTemperatureFactor` remains the exported
  // number-only accessor, retained per spec §4.3; the line above was its last
  // production call site, so it now has none and is referenced only by the
  // characterization fixtures.
  //
  // EBATT-964 Sprint 5: a NiCd result NEVER calls `evaluateTemperatureCorrection`
  // — its clamp and below-table warning are the lead-acid method's, and a cold
  // NiCd answer is governed by the manufacturer derating already applied inside
  // each section term. `temperatureFactor` reports the effective ratio
  // F_T ÷ F_0 (1 when no derating governs or the 20 °C size was held).
  let temperatureVerdict: TemperatureCorrectionVerdict | undefined;
  let temperatureFactor: number;
  if (batteryType === "nicad") {
    temperatureVerdict = undefined;
    temperatureFactor =
      deratedCellSize !== undefined ? deratedCellSize / uncorrectedCellSize : 1;
  } else {
    temperatureVerdict = evaluateTemperatureCorrection(temp);
    temperatureFactor = temperatureVerdict.factor;
  }
  // #638: aging factor scales required capacity LINEARLY (see the multiply
  // below), so a user who deliberately enters 1.5 for a long-service or
  // high-temperature installation and is silently given VRLA's 1.25 receives a
  // 20 % undersize on the headline number of a paid engineering report. Until
  // now no caller could override it — not the AI tool, not the public REST
  // route. `??` matches the `temperature ?? 25` idiom above: omitted means
  // "use the chemistry default".
  const agingFactor = agingFactorOverride ?? batterySpec.agingFactor;

  // EBATT-964 Sprint 5 / spec §2.5: a NiCd result's capacity base is F_T when
  // the derated walk governs, or F_20 when the 20 °C size was held. The
  // reported ratio must NOT be multiplied in again — it is F_T ÷ F_0, and F_T
  // is already the base. Every other chemistry keeps today's arithmetic exactly.
  const capacityBeforeAgeing =
    batteryType === "nicad"
      ? deratedCellSize ?? uncorrectedCellSize
      : uncorrectedCellSize * temperatureFactor;
  const requiredCellCapacity = Math.ceil(
    capacityBeforeAgeing * agingFactor * margin,
  );

  // EBATT-441 / ADR-017 (i) / ADR-019 (c). This block sits BELOW
  // `requiredCellCapacity` deliberately: the re-base must not be able to reach
  // the capacity arithmetic. See SPEC §7.1.
  //
  // THE GATE IS "SOME VOLTAGE FIELD IS SET", NOT "THE OBJECT EXISTS". The route
  // always forwards an options object, so gating on `voltageInputs != null`
  // would put EVERY existing request on the new path, emit the nominal-fallback
  // disclosure and break the three exact pins in SPEC §7.4.
  // `hasAnyVoltageWindowInput` is that gate and deliberately ignores
  // `cableVoltageDrop`, which carries `.default(0)` and is therefore always set.
  const voltageWindow = hasAnyVoltageWindowInput(voltageInputs)
    ? evaluateVoltageWindow(
        buildVoltageWindowInputs({
          batteryType,
          systemVoltage: voltage,
          // The engine's OWN duty-cycle total, in minutes — never a
          // re-derivation. Re-deriving is how the schema and the engine come to
          // validate one run-time and evaluate another.
          totalDurationMinutes: totalDuration,
          // `hasAnyVoltageWindowInput` already proved this non-null, but
          // TypeScript cannot narrow through a function call. `?? {}`, never `!`.
          fields: voltageInputs ?? {},
        }),
      )
    : null;

  const cellsInSeries = voltageWindow
    ? voltageWindow.basis.cells // §6.2.2 rule 1, or its DISCLOSED nominal fallback
    : Math.ceil(voltage / (CELL_VOLTAGES[batteryType] || 2.0)); // unchanged path
  const stringCapacity = requiredCellCapacity;
  // #709: energy derives from the CEILED capacity the result headlines, so
  // `energyCapacity` can never disagree with `requiredCellCapacity` × voltage.
  const energyCapacity = (Math.ceil(requiredCellCapacity) * voltage) / 1000;

  // EBATT-437 / ADR-015 presentation contract: `worstCaseKt` is the Kt of the
  // LARGEST SIGNED TERM WITHIN the governing section — not the Kt of "period
  // `worstCasePeriod`". `worstCasePeriod` is now `S*`, a COUNT of periods
  // (ADR-015 `:713`), so the old `periods[worstCasePeriod - 1].Kt` would index
  // a count as an ordinal. The two genuinely differ: D1 governs at `S* = 2`
  // while its largest term is period 1's (Kt 1.0, not period 2's 0.999947).
  // Periods outside `S*` are excluded by the slice — their Kt was zeroed above.
  // Strict `>` keeps the LOWEST period on an exact tie, matching `walkSections`.
  let worstCaseKtPeriod = 0;
  let worstCaseKt = 1.0;
  let largestTermAh = 0;
  periods.slice(0, worstCasePeriod).forEach((period) => {
    if (worstCaseKtPeriod === 0 || period.cellSizeContribution > largestTermAh) {
      largestTermAh = period.cellSizeContribution;
      worstCaseKtPeriod = period.periodNumber;
      worstCaseKt = period.Kt;
    }
  });

  // EBATT-456 (P24): the label names the tier that produced the GOVERNING
  // section's Kt — the number the customer procures against — not "some
  // period took tier X". Derived through the SAME `sourceAt` chokepoint as
  // the note-channel rollups at :692-697, so no fourth resolution path can
  // drift from the three that exist.
  //
  // UNGATED, unlike those two rollups, and deliberately: the label must be
  // emitted for EVERY result, including ones where no bound bit — that is
  // the `catalogue-table` arm. Their `p.ktFloorApplied &&` guard exists to
  // stop `sourceAt` re-resolving at the `timeToEnd === 0` that
  // `calculateCellSizeContributions` writes for periods OUTSIDE `S*`
  // (:685-688). This call cannot hit that: `worstCaseKtPeriod` is only ever
  // assigned from `periods.slice(0, worstCasePeriod)` above (:763-766), i.e.
  // strictly INSIDE `S*`, where `timeToEnd > 0`. That is an INHERITED
  // invariant of the slice, not a local one — if the slice ever changes,
  // re-check this call.
  //
  // `worstCaseKtPeriod === 0` means no section governs. There is then no
  // governing Kt to attribute, and tier 3 is what `resolveKtAt` returns when
  // no bound bit, so "table" is the honest fallback rather than an invented
  // arm.
  const governingPeriod = periods.find(
    (p) => p.periodNumber === worstCaseKtPeriod,
  );
  const sizingProvenance = resolveSizingProvenance(
    batteryType,
    governingPeriod ? sourceAt(governingPeriod) : "table",
  );

  const effectiveEfficiency = batterySpec.efficiency;
  const tempDeviation = Math.abs(temp - 25) / 50;
  const tempMarginAdjustment = 1 + 0.05 * tempDeviation;

  // EBATT-457 (P09) / ADR-018 (b.11): computed AFTER `requiredCellCapacity`
  // is final, against the SAME rounded value below — `calculateCellSizeContributions`
  // above never touches `loadAtEnd`/`duration` (read in full this sprint), so
  // `periods` still carries the duty cycle's true withdrawn Ah.
  const dod = evaluateDepthOfDischarge(
    periods,
    Math.ceil(requiredCellCapacity),
    batteryType,
  );

  // EBATT-964 Sprint 5 / spec §4.7: the NiCd note block, built once after
  // `datasheetGoverned` is known, replaces the out-of-scope method/margin/
  // temperature pushes inside `generateComplianceNotes`. At and above 20 °C
  // `nicadDerating` is undefined, so no temperature/source/held note is added.
  const nicadNotes =
    batteryType === "nicad"
      ? buildNicadComplianceNotes({
          datasheetGoverned,
          designMargin: margin,
          ageingFactor: agingFactor,
          ageingEntered: agingFactorOverride !== undefined,
          ...(nicadDerating
            ? {
                derating: {
                  plate: nicadDerating.plate,
                  effectiveFactor: temperatureFactor,
                  heldAt20: nicadHeldAt20,
                },
              }
            : {}),
        })
      : undefined;

  const { warnings, complianceNotes } = generateComplianceNotes(
    loadAnalytics.peakToAverageRatio,
    temp,
    margin,
    temperatureFactor,
    batteryType,
    envelopeGoverned,
    longEndClampApplied,
    constructionClassBasis,
    datasheetGoverned,
    dod,
    temperatureVerdict,
    governingTiers,
    nicadNotes,
  );

  // EBATT-964 Sprint 5 / spec §4.8 item 5: warn ONCE when a period inside the
  // governing section is shorter than the plate type's fastest published
  // curve. Never on a held-at-20 result: no published factor was used there, so
  // "the lowest published factor was used" would be false (Claim ↔ Effect).
  const nicadShortTime =
    nicadDerating !== undefined &&
    !nicadHeldAt20 &&
    periods
      .slice(0, worstCasePeriod)
      .some((p) => nicadDerating.beyondFastestCurve(p.timeToEnd));
  if (nicadShortTime) warnings.push(NICAD_SHORT_TIME_WARNING);

  // EBATT-787 / ADR-019 (b.2): reported, never fed back. `cellsInSeries` above is final;
  // temperature reaches it only through the end voltage (ruling G).
  const chargeVoltageCompensation = evaluateChargeVoltageCompensation({
    batteryType,
    temperatureC: temp,
    window: voltageWindow,
  });
  const coldWarnings = chargeCompensationWarnings(chargeVoltageCompensation);
  const windowWarnings = voltageWindow ? [...warnings, ...voltageWindow.warnings] : warnings;
  const allWarnings =
    coldWarnings.length > 0 ? [...windowWarnings, ...coldWarnings] : windowWarnings;

  return {
    uncorrectedCellSize,
    temperatureFactor,
    designMargin: margin,
    agingFactor,
    requiredCellCapacity: Math.ceil(requiredCellCapacity),
    cellsInSeries,
    voltageWindow,
    stringCapacity: Math.ceil(stringCapacity),
    energyCapacity: Math.round(energyCapacity * 10) / 10,
    periods,
    worstCasePeriod,
    maxCumulativeCellSize,
    // EBATT-441: APPEND-ONLY. Nothing is inserted mid-array and nothing is
    // reordered — SPEC §7.4 pins `warnings` to `[]` and `complianceNotes` to an
    // exact arity-3 array for the no-inputs case, and both hold because the
    // ternary takes the `null` branch and returns the original array untouched.
    // EBATT-787: the cold-equalize warning appends after the window's, and only on a breach.
    warnings: allWarnings,
    complianceNotes: voltageWindow
      ? [...complianceNotes, ...voltageWindow.notes]
      : complianceNotes,
    ...loadAnalytics,
    worstCaseKt,
    worstCaseKtPeriod,
    effectiveEfficiency,
    tempMarginAdjustment,
    subHourFloorApplied,
    longEndClampApplied,
    constructionClassBasis,
    sizingProvenance,
    // EBATT-986: present ONLY when true. Emitting a false/undefined key on
    // every result would change `Object.keys` and the canonical hash of the
    // frozen lead-acid corpus (`ieee485-frozen-lead-acid.test.ts:675-699`).
    ...(datasheetGoverned ? { datasheetKtApplied: true } : {}),
    // EBATT-724 / DV-13: APPEND-ONLY, after every pre-existing key, and read-only:
    // it takes values computed above and the same `sourceAt` chokepoint, and moves
    // no number. `periods.slice(0, worstCasePeriod)` is the governing section,
    // the same slice `worstCaseKt` is read from; inside it `timeToEnd > 0`.
    capacityRatingBasis: deriveCapacityRatingBasis({
      batteryType,
      designEndVoltage: voltageWindow?.inputs.endOfDischargeVoltage ?? null,
      curveEndVoltage: datasheetCurve?.endVoltageVpc ?? null,
      governingTiers,
      // EBATT-946 S3: the curve's own anchor (300 for NiCd C5, 480 for lead-acid).
      curveAnchorMinutes: datasheetCurve?.anchorMinutes ?? null,
    }),
    // EBATT-787 / ADR-019 (b.2): APPEND-ONLY, after `capacityRatingBasis`; reported, never read back.
    chargeVoltageCompensation,
  };
}
