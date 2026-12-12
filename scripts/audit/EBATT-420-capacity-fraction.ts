/**
 * EBATT-420 Sprint 1 (P21) — offline derivation of the catalogue VRLA capacity-fraction curve
 * from EBATT-408's committed production capture.
 *
 * Usage:  npm run audit:capacity-fraction
 *
 * OFFLINE: no database, no network, no arguments. It reads a file already tracked on
 * origin/main by a plain relative path, so a reviewer on a clean checkout of the PR branch gets
 * the same numbers with no ref fetching and no /tmp staging (SPEC §8.A item 4). It REPORTS the
 * derivation and rules on nothing: the 480-minute anchor is a stated basis (DP-40), and a
 * re-cut directed by ADR-016 (P17) is a change to ANCHOR_MINUTES, not a new dispatch.
 */
import { readFileSync } from "node:fs";
import {
  classifyDischargeSeries,
  type DischargePoint,
} from "../../src/lib/validation/synthetic-discharge";
import {
  CONSTRUCTION_CLASSES,
  inferConstructionClass,
  type ConstructionClass,
} from "../../src/lib/calculations/shared/construction-class";

/** Re-exported from the shared module (EBATT-446 Sprint 1) so every existing import site in
 *  this repo keeps resolving unmodified. */
export { inferConstructionClass };
export type { ConstructionClass };

export const ANCHOR_MINUTES = 480;
export const EXPORT_PATH = "scripts/audit/data/EBATT-408-raw-output.json";
/** Durations the per-class spread is reported at (SPEC §5 Sprint 3 item 7). */
const PER_CLASS_GRID = [5, 15, 30, 60];
/** Sub-hour durations the measured-and-anchorable percentile table is reported at (SPEC §5
 *  Sprint 3 item 6). 60 is included deliberately: it is the boundary row EBATT-419's cut A
 *  carries and the last row that record's floor table states. */
const SUB_HOUR_GRID = [5, 10, 15, 30, 45, 60];

/**
 * EBATT-442 Sprint 1 (P15) — percentile for the per-class conservative envelope.
 *
 * P10 continues ADR-016 (l.i)'s ratified interim choice (`:530-537`) — "P10 over the 152
 * measured-and-anchorable series is the correct interim percentile" — so the envelope is
 * directly comparable to the floor it supersedes. `ADR-016:528` expressly does not pre-empt
 * this choice. Kt is a DIVISOR (`ieee485-section-walk.ts:84`), so a LOWER fraction RAISES
 * required capacity: conservative means the envelope sits BELOW the median curve.
 */
export const ENVELOPE_PERCENTILE = 0.1;

/**
 * Minimum class size for a percentile to be REPORTED as measured.
 *
 * At `n = 12` (T12V) a P10 falls between the 1st and 2nd order statistics, so the value is
 * an extrapolation into the tail rather than an observation of it. Classes below this
 * threshold are emitted with `basis: "insufficient-n"` and a `note` — never silently
 * dropped, and never silently reported as if measured.
 */
export const MIN_SERIES_FOR_ENVELOPE = 20;

/** Durations the envelope is reported at (EBATT-442 SPEC §4.2). Spans the full
 *  engine-relevant range; 480 is the anchor and is 1.0000 by construction. Kept ASCENDING —
 *  `printPerClassEnvelope()` iterates it for display order, and the running-minimum repair
 *  reverses it locally rather than storing it descending. */
export const ENVELOPE_GRID = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480];

/**
 * EBATT-442 Sprint 3 — the single constructed cell this item fills, and its reference.
 *
 * `OPzV` carries no 5-minute row and is the most conservative class at every duration it does
 * carry, so this is the highest-value hole in the envelope: 5 min is where the shipped generic
 * table is 2.244x high (`ADR-016:424`, `:475`). The other five holes (`OPzV` at 10/45/90,
 * `ST`/`T12V` at 360) stay ABSENT through the end of this item.
 */
export const OPZV_CONSTRUCTION = { cls: "OPzV", durationMinutes: 5, referenceMinutes: 15 } as const;

/**
 * Largest tolerated `max(r) / min(r)` across the contributing classes' 5/15 bound ratios before
 * a single scale factor is indefensible and the cell falls back to ABSENT (SPEC §5 Sprint 3
 * option D).
 *
 * A STATED JUDGEMENT, not a derived quantity: chosen against the ~1.09x spread this capture
 * actually shows, with headroom, but tight enough that a genuinely divergent future capture
 * trips it rather than publishing an averaged-away number. SPEC §5 Sprint 3 forbids averaging
 * silently; this is the threshold at which the code refuses instead.
 */
export const RATIO_SPREAD_MAX = 1.25;

/** Minimum MEASURED contributing classes for a scale factor to be defensible. One class is an
 *  anecdote — there would be no spread to check and no way for guard 5 to fire. */
export const MIN_RATIO_CONTRIBUTORS = 2;

/** One row of the EBATT-408 capture's Q5 result set, as stored. `tenant_id` is present in every
 *  row and is declared here so this interface mirrors the capture rather than a subset of it. */
export interface Q5Row {
  id: number;
  tenant_id: string;
  model_name: string;
  chemistry: string;
  nominal_capacity_ah: number;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
  implied_ah: number;
}

/** `${model_name}|${end_voltage_vpc}` — the series key used throughout. */
export type SeriesKey = string;

export interface Series {
  key: SeriesKey;
  modelName: string;
  endVoltageVpc: number;
  rows: Q5Row[];
}

/** Sourced from the shared module (EBATT-446 Sprint 1) — kept as a local binding since every
 *  internal call site in this file already refers to it as `CLASSES`. */
const CLASSES: ConstructionClass[] = CONSTRUCTION_CLASSES;

export interface CurvePoint {
  durationMinutes: number;
  n: number;
  p10: number;
  p25: number;
  median: number;
}

export interface PopulationReport {
  vrlaSeries: number;
  anchorable: number;
  measured: number;
  measuredAndAnchorable: number;
  anchorableNotMeasured: SeriesKey[];
  measuredNotAnchorable: SeriesKey[];
}

export type EnvelopeBasis = "measured" | "constructed" | "insufficient-n";

export interface EnvelopePoint {
  cls: ConstructionClass;
  durationMinutes: number;
  /** Series in this class carrying a fraction at this duration. `0` iff constructed. */
  n: number;
  /** The percentile as computed, BEFORE monotone repair. `null` when `n === 0`. */
  raw: number | null;
  /** The published bound: `raw` after running-minimum repair, or a constructed value. */
  bound: number;
  basis: EnvelopeBasis;
  /** Present iff `basis !== "measured"`; states why the cell is not an observation. */
  note?: string;
}

export interface DerivationResult {
  populations: PopulationReport;
  /** Curve over all anchorable series — the blocked record §5.1 population. */
  anchorableCurve: CurvePoint[];
  /** Curve over measured-and-anchorable series only. */
  measuredCurve: CurvePoint[];
  /** RATIFIED SPREAD ANALYSIS — medians, 182-series anchorable population, 4 durations.
   *  DO NOT CHANGE (EBATT-442 SPEC §4.1): `ADR-016:528` cites it and the merged test
   *  `ieee485-capacity-fraction-derivation.test.ts:176-200` pins it. The conservative
   *  envelope is a SEPARATE field below; the two coexist. A (class, duration) pair with no
   *  rows is ABSENT, not zero. */
  perClass: Array<{ cls: ConstructionClass; durationMinutes: number; n: number; median: number }>;
  /** NEW (EBATT-442): the conservative envelope. 152-series measured-and-anchorable
   *  population, `ENVELOPE_GRID`, `ENVELOPE_PERCENTILE`. */
  perClassEnvelope: EnvelopePoint[];
}

const f4 = (x: number): string => x.toFixed(4).padStart(8);
const pad = (x: number | string, w: number): string => String(x).padStart(w);

/**
 * Linear (inclusive) interpolation between order statistics: i = (n-1)p, interpolating between
 * floor(i) and ceil(i) — numpy's default, R type 7. PINNED, not incidental: nearest-rank and
 * lower-index methods deviate in the fourth decimal at these population sizes, so a
 * re-derivation under another method could not be reconciled with the committed record.
 */
function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** The classifier is IMPORTED, never reimplemented; it sorts internally, so rows pass raw. */
const seriesPoints = (s: Series): DischargePoint[] =>
  s.rows.map((r) => ({ durationMinutes: r.duration_minutes, amps: r.amps }));

export function loadQ5Rows(exportPath: string = EXPORT_PATH): Q5Row[] {
  const raw = JSON.parse(readFileSync(exportPath, "utf8")) as {
    queries?: Array<{ label: string; results: Q5Row[] }>;
  };
  // The capture is { database, statements, queries[] } — NOT an object keyed Q1..Q5, so a
  // `raw.Q5` lookup returns undefined. Select by label prefix, never by index
  // (EBATT-408-classify.ts:56 / EBATT-419-sub-hour-floor.ts:110).
  const q5 = raw.queries?.find((q) => /^Q5\b/.test(String(q.label ?? "")));
  if (!q5 || !Array.isArray(q5.results)) {
    throw new Error(`No Q5 result set (label matching /^Q5\\b/) found in ${exportPath}.`);
  }
  return q5.results;
}

export function groupVrlaSeries(rows: Q5Row[]): Map<SeriesKey, Series> {
  const out = new Map<SeriesKey, Series>();
  // VRLA only: lithium rows are nominal_capacity_ah / (t/60) by construction (#702) and would
  // return exactly 1.0 at every duration, carrying no rate information.
  for (const row of rows.filter((r) => r.chemistry === "VRLA")) {
    const key: SeriesKey = `${row.model_name}|${row.end_voltage_vpc}`;
    const s = out.get(key) ?? {
      key,
      modelName: row.model_name,
      endVoltageVpc: row.end_voltage_vpc,
      rows: [] as Q5Row[],
    };
    s.rows.push(row);
    out.set(key, s);
  }
  return out;
}

/**
 * Capacity fractions for one series, normalised to ITS OWN anchor row.
 *
 * Returns null when the series carries no row at `anchorMinutes` — those series are excluded
 * from the curve, not defaulted. A per-product ratio cancels the ~2x systematic offset
 * EBATT-408 Q1 measured in the `amps` column; dividing by `nominal_capacity_ah` would import it
 * whole, which is why that column is not read here at all.
 */
export function capacityFractions(
  series: Series,
  anchorMinutes: number = ANCHOR_MINUTES,
): Map<number, number> | null {
  const anchor = series.rows.find((r) => r.duration_minutes === anchorMinutes);
  if (!anchor) return null;
  const reference = (anchor.amps * anchorMinutes) / 60;
  const out = new Map<number, number>();
  for (const row of series.rows) {
    out.set(row.duration_minutes, (row.amps * row.duration_minutes) / 60 / reference);
  }
  return out;
}

/** Built by iterating the population's OWN fractions. Enumerating "all distinct VRLA durations"
 *  instead yields 21 points, four of them empty (2880/6000/7200/14400 belong to long-duration
 *  series that carry no 480-minute row and are therefore not anchorable). */
function buildCurve(population: Series[]): CurvePoint[] {
  const byDuration = new Map<number, number[]>();
  for (const s of population) {
    const fractions = capacityFractions(s);
    if (!fractions) continue;
    for (const [t, v] of fractions) byDuration.set(t, [...(byDuration.get(t) ?? []), v]);
  }
  return [...byDuration.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([durationMinutes, v]) => ({
      durationMinutes,
      n: v.length,
      p10: percentile(v, 0.1),
      p25: percentile(v, 0.25),
      median: percentile(v, 0.5),
    }));
}

/** The `insufficient-n` justification. States the constant and the reason rather than a
 *  record section number, because the record is EBATT-442 Sprint 4's deliverable. */
const INSUFFICIENT_N_NOTE =
  `n < MIN_SERIES_FOR_ENVELOPE (${MIN_SERIES_FOR_ENVELOPE}): a P${ENVELOPE_PERCENTILE * 100} at ` +
  "this class size falls between the 1st and 2nd order statistics, so it is an extrapolation " +
  "into the tail rather than an observation of it. A consumer must not read this cell as a " +
  "measured bound.";

/** One class's 5/15 bound ratio, as it contributes to the construction's scale factor. */
interface RatioContributor {
  cls: ConstructionClass;
  ratio: number;
}

/**
 * EBATT-442 Sprint 3 — the `OPzV` 5-minute cell, constructed (SPEC §5 Sprint 3 option B).
 *
 * Scales `OPzV`'s own 15-minute bound by the SMALLEST 5/15 bound ratio observed on the classes
 * that carry both durations with a `measured` basis. Two decisions the spec leaves open, made
 * explicitly here rather than buried:
 *
 *   - `min`, NOT a mean or median. `Kt` is a DIVISOR (`ieee485-section-walk.ts:84`), so a LOWER
 *     fraction RAISES required capacity. The smallest ratio therefore yields the lowest — most
 *     conservative — bound, and is the only aggregator for which a widening spread cannot move
 *     the answer in the non-conservative direction. SPEC §5 Sprint 3 forbids averaging silently.
 *   - Contributors are restricted to `basis === "measured"` cells. Deriving the factor from an
 *     `insufficient-n` cell, which this module itself calls "an extrapolation into the tail
 *     rather than an observation of it", would launder that extrapolation into a construction.
 *
 * Ratios are taken over `bound`, not `raw`: `bound` is the published quantity and is
 * non-decreasing in duration after the repair, so `r <= 1` holds by construction and the
 * strictly-below acceptance constraint follows from the arithmetic rather than from luck.
 *
 * Returns `null` — the cell stays ABSENT, which is SPEC §5 Sprint 3's option D and needs no
 * separate code path — on any of six ordered guards. Absence is a result, not a failure.
 */
function constructOpzvFiveMinute(cells: EnvelopePoint[], grid: number[]): EnvelopePoint | null {
  const { cls, durationMinutes, referenceMinutes } = OPZV_CONSTRUCTION;

  // 1. The grid must carry both durations. Keeps `perClassEnvelope(..., customGrid)` callers
  //    safe: a caller that asked for neither 5 nor 15 gets no cell it did not ask for.
  if (!grid.includes(durationMinutes) || !grid.includes(referenceMinutes)) return null;

  // 2. MEASUREMENT ALWAYS BEATS CONSTRUCTION. If a future capture gives OPzV a real 5-minute
  //    row, this must not overwrite it.
  if (cells.some((e) => e.cls === cls && e.durationMinutes === durationMinutes)) return null;

  // 3. Nothing to scale without the reference cell.
  const reference = cells.find((e) => e.cls === cls && e.durationMinutes === referenceMinutes);
  if (!reference) return null;

  // 4. Enough measured contributors to speak of a ratio at all.
  const contributors = CLASSES.filter((c) => c !== cls)
    .map((c): RatioContributor | null => {
      const short = cells.find((e) => e.cls === c && e.durationMinutes === durationMinutes);
      const long = cells.find((e) => e.cls === c && e.durationMinutes === referenceMinutes);
      if (!short || !long) return null;
      if (short.basis !== "measured" || long.basis !== "measured") return null;
      if (!(long.bound > 0)) return null; // no ratio is defined against a zero reference
      return { cls: c, ratio: short.bound / long.bound };
    })
    .filter((x): x is RatioContributor => x !== null);
  if (contributors.length < MIN_RATIO_CONTRIBUTORS) return null;

  const ratios = contributors.map((c) => c.ratio);
  const minRatio = Math.min(...ratios);
  const maxRatio = Math.max(...ratios);
  const spread = maxRatio / minRatio;

  // 5. A single scale factor must be defensible across the contributors. Written as a NEGATED
  //    `<=` so a NaN spread refuses rather than passes.
  if (!(spread <= RATIO_SPREAD_MAX)) return null;

  const bound = minRatio * reference.bound;

  // 6. The first non-negotiable acceptance constraint (SPEC §5 Sprint 3) as a RUNTIME guard,
  //    not merely a test: a value at or above the 15-minute bound would overstate Kt at 5 min
  //    and UNDERSTATE required capacity. Unreachable while every `r < 1`; present so a future
  //    capture whose repair flattened a contributor's 5 and 15 bounds cannot publish a
  //    non-conservative cell.
  if (!(bound < reference.bound)) return null;

  return {
    cls,
    durationMinutes,
    n: 0,
    raw: null,
    bound,
    basis: "constructed",
    // Built from the LIVE values, never a static string, so the justification cannot drift from
    // the numbers it describes. The "not a measurement" phrasing is the precedent set by
    // `kt-floor-lead-acid.ts:100-106`, whose constructed entries carry the same words.
    note:
      `CONSTRUCTED monotone bound — not a measurement (EBATT-442 Sprint 3, SPEC §5 option B). ` +
      `${cls}@${referenceMinutes} bound ${reference.bound.toFixed(4)} scaled by the SMALLEST ` +
      `${durationMinutes}/${referenceMinutes} bound ratio among the measured classes carrying ` +
      `both: ${contributors.map((c) => `${c.cls} ${c.ratio.toFixed(4)}`).join(", ")} ` +
      `(spread ${spread.toFixed(4)}x <= RATIO_SPREAD_MAX ${RATIO_SPREAD_MAX}); factor ` +
      `${minRatio.toFixed(4)} -> ${bound.toFixed(4)}. min, NOT mean: Kt is a DIVISOR ` +
      `(ieee485-section-walk.ts:84), so the smallest ratio gives the most conservative bound. ` +
      `n = 0 and raw = null: this cell is not an observation and must not be read as one.`,
  };
}

/**
 * Per-class conservative envelope over the measured-and-anchorable population.
 *
 * Distinct from `derive().perClass`, which is the RATIFIED SPREAD ANALYSIS (medians, 4
 * durations, 182-series anchorable population) and is deliberately left untouched — see
 * EBATT-442 SPEC §4.1 and `ADR-016:528`. Both artifacts coexist: the spread analysis says a
 * single curve is the wrong instrument; the envelope says what the bound is.
 *
 * Sprint 2 applies the running-minimum repair from the long end down (see the loop below).
 * Sprint 3 splices in the one `basis: "constructed"` cell (`OPzV` at 5 min) AFTER the per-class
 * loop, because the construction reads OTHER classes' repaired bounds.
 */
export function perClassEnvelope(
  measuredAndAnchorable: Series[],
  grid: number[] = ENVELOPE_GRID,
): EnvelopePoint[] {
  const out: EnvelopePoint[] = [];
  const ascending = [...grid].sort((a, b) => a - b);
  for (const cls of CLASSES) {
    const members = measuredAndAnchorable.filter((s) => inferConstructionClass(s.modelName) === cls);
    const cells: EnvelopePoint[] = [];
    for (const t of ascending) {
      // Each (class, duration) cell is independent — the rule `derive()`'s perClass loop
      // already follows. A family absent at one duration must never suppress the other
      // families at that duration, nor that family at other durations.
      const v = members
        .map((s) => capacityFractions(s)?.get(t))
        .filter((x): x is number => x !== undefined);
      // ABSENCE, NOT ZERO. Sprint 3 constructs exactly ONE of these holes (OPzV at 5 min,
      // spliced in after this loop); the other five remain absent by design.
      if (v.length === 0) continue;
      const raw = percentile(v, ENVELOPE_PERCENTILE);
      const measured = v.length >= MIN_SERIES_FOR_ENVELOPE;
      cells.push({
        cls,
        durationMinutes: t,
        n: v.length,
        raw,
        bound: raw, // repaired immediately below, per class, over this class's OWN cells.
        basis: measured ? "measured" : "insufficient-n",
        ...(measured ? {} : { note: INSUFFICIENT_N_NOTE }),
      });
    }

    // EBATT-442 Sprint 2 — running minimum from the LONG end DOWN, per class:
    //   bound[t] = min(raw[t], bound[t_next_longer_present])
    // A repaired cell can only move DOWNWARD, which LOWERS Kt and RAISES required capacity —
    // the conservative direction (Kt is a DIVISOR, `ieee485-section-walk.ts:84`). This is the
    // rule ADR-016 (l.i) `:530-537` ratified and `kt-floor-lead-acid.ts:100-106` implements.
    // An "upward correction" is never a fix: ADR-016 `:518-519` records that raising the
    // 10-minute entry to 0.2315 would silently cut required capacity there by 27%.
    //
    // THE NEIGHBOUR IS THE NEXT PRESENT CELL, NOT THE NEXT GRID SLOT. `cells` holds only the
    // durations this class actually carries (OPzV is absent at 5/10/45/90, ST and T12V at
    // 360), so walking grid slots and reading a missing neighbour as 0 or undefined would
    // corrupt every shorter bound in the chain.
    //
    // Seeded with +Infinity, not 1.0, so the 480-minute anchor's own `raw` is the seed: if
    // the anchor were ever not 1.0 the bound would follow the data instead of an assumption.
    // `raw` is never overwritten — it is the audit trail the tests pin independently.
    let running = Number.POSITIVE_INFINITY;
    for (let i = cells.length - 1; i >= 0; i--) {
      running = Math.min(running, cells[i].raw as number);
      cells[i].bound = running;
    }
    out.push(...cells);
  }

  // EBATT-442 Sprint 3 — the construction runs AFTER the per-class loop because it reads other
  // classes' REPAIRED bounds, which do not all exist until every class has been walked.
  const constructed = constructOpzvFiveMinute(out, ascending);
  if (constructed) {
    // Spliced at OPzV's own first position so the array stays class-major, duration-ascending:
    // `printPerClassEnvelope` and the test's `cellsOf()` both rely on that order, and guard 2
    // guarantees the first OPzV cell is at a duration longer than 5.
    out.splice(
      out.findIndex((e) => e.cls === constructed.cls),
      0,
      constructed,
    );
  }
  return out;
}

export function derive(rows: Q5Row[]): DerivationResult {
  const series = [...groupVrlaSeries(rows).values()];
  const anchorable = series.filter((s) => capacityFractions(s) !== null);
  const measured = series.filter(
    (s) => classifyDischargeSeries(seriesPoints(s)).provenance === "measured",
  );
  // Genuine set differences, never `anchorable.length === measured.length`: this item exists
  // BECAUSE a 182 == 182 count equality was mistaken for set identity and is a coincidence.
  const measuredKeys = new Set(measured.map((s) => s.key));
  const anchorableKeys = new Set(anchorable.map((s) => s.key));
  const measuredAndAnchorable = anchorable.filter((s) => measuredKeys.has(s.key));

  const perClass: DerivationResult["perClass"] = [];
  for (const t of PER_CLASS_GRID) {
    for (const cls of CLASSES) {
      // Each (class, duration) cell is independent: a family missing at one duration must never
      // suppress the other families at that duration, nor that family at other durations.
      const v = anchorable
        .filter((s) => inferConstructionClass(s.modelName) === cls)
        .map((s) => capacityFractions(s)?.get(t))
        .filter((x): x is number => x !== undefined);
      if (v.length > 0) {
        perClass.push({ cls, durationMinutes: t, n: v.length, median: percentile(v, 0.5) });
      }
    }
  }

  return {
    populations: {
      vrlaSeries: series.length,
      anchorable: anchorable.length,
      measured: measured.length,
      measuredAndAnchorable: measuredAndAnchorable.length,
      anchorableNotMeasured: anchorable.filter((s) => !measuredKeys.has(s.key)).map((s) => s.key),
      measuredNotAnchorable: measured.filter((s) => !anchorableKeys.has(s.key)).map((s) => s.key),
    },
    anchorableCurve: buildCurve(anchorable),
    measuredCurve: buildCurve(measuredAndAnchorable),
    perClass,
    perClassEnvelope: perClassEnvelope(measuredAndAnchorable),
  };
}

function main(): void {
  const rows = loadQ5Rows();
  const series = [...groupVrlaSeries(rows).values()];
  const counts = { measured: 0, derived: 0, unknown: 0 };
  for (const s of series) counts[classifyDischargeSeries(seriesPoints(s)).provenance] += 1;
  const nonAnchorable = series.filter((s) => capacityFractions(s) === null);
  const durs = (s: Series): number[] => s.rows.map((r) => r.duration_minutes);
  const below = nonAnchorable.filter((s) => Math.max(...durs(s)) < ANCHOR_MINUTES).length;
  const above = nonAnchorable.filter((s) => Math.min(...durs(s)) > ANCHOR_MINUTES).length;
  const {
    populations: p,
    anchorableCurve,
    measuredCurve,
    perClass,
    perClassEnvelope: envelope,
  } = derive(rows);

  console.log(`EBATT-420 catalogue capacity-fraction derivation
Source: ${EXPORT_PATH} (Q5, ${rows.length} rows) — offline, tracked, read by relative path
Anchor: each series' own ${ANCHOR_MINUTES}-minute row (DP-40 stated basis, NOT a ruling)

=== POPULATIONS ===
VRLA series: ${p.vrlaSeries}
classifyDischargeSeries: measured=${counts.measured} derived=${counts.derived} unknown=${counts.unknown}
Anchorable (carry a ${ANCHOR_MINUTES}-min row): ${p.anchorable}   non-anchorable: ${nonAnchorable.length} (${below} entirely below, ${above} entirely above, ${nonAnchorable.length - below - above} straddling)
Measured-and-anchorable (intersection): ${p.measuredAndAnchorable}
Anchorable but NOT measured: ${p.anchorableNotMeasured.length}   Measured but NOT anchorable: ${p.measuredNotAnchorable.length}
Symmetric difference: ${p.anchorableNotMeasured.length + p.measuredNotAnchorable.length} — the equal 182/182 counts are a COINCIDENCE, not set identity
  e.g. anchorable-not-measured: ${p.anchorableNotMeasured.slice(0, 2).join(", ")}
  e.g. measured-not-anchorable: ${p.measuredNotAnchorable.slice(0, 2).join(", ")}`);

  printCurves(anchorableCurve, measuredCurve);
  printMeasuredPercentiles(measuredCurve);
  printAggregateEnvelopeCurve(measuredCurve);
  printPerClass(perClass);
  printPerClassEnvelope(envelope);
}

function printCurves(anchorableCurve: CurvePoint[], measuredCurve: CurvePoint[]): void {
  console.log(
    `\n=== CURVES (${anchorableCurve.length} durations; percentiles by linear interpolation between order statistics) ===\n` +
      "  dur   anch_n  anch_P10  anch_P25  anch_med   meas_n  meas_med   |diff|",
  );
  const measuredAt = new Map(measuredCurve.map((c) => [c.durationMinutes, c]));
  let maxDiff = 0;
  for (const c of anchorableCurve) {
    // The two curves are independent axes: a duration the measured curve lacks prints "absent",
    // and is never dropped from the table nor read as zero.
    const m = measuredAt.get(c.durationMinutes);
    const diff = m ? Math.abs(c.median - m.median) : undefined;
    maxDiff = Math.max(maxDiff, diff ?? 0);
    console.log(
      `  ${pad(c.durationMinutes, 4)} ${pad(c.n, 7)} ${f4(c.p10)} ${f4(c.p25)} ${f4(c.median)}   ${pad(m?.n ?? "absent", 6)} ${m ? f4(m.median) : "  absent"} ${diff === undefined ? "  absent" : f4(diff)}`,
    );
  }
  console.log(`  Max |anchorable - measured| median divergence across shared durations: ${maxDiff.toFixed(4)}`);
}

/**
 * The sub-hour percentile table over the measured-and-anchorable population, which `derive()`
 * already computes but `printCurves` reports for the anchorable curve only. Print-only: it reads
 * `measuredCurve` and changes no derivation. Without it the table SPEC §5 Sprint 3 item 6 puts in
 * the record is not reproducible by the one command §5 item 8 tells a reviewer to run.
 */
function printMeasuredPercentiles(measuredCurve: CurvePoint[]): void {
  console.log(
    "\n=== SUB-HOUR PERCENTILES (measured-and-anchorable population, 152 series) ===\n" +
      "  Linear interpolation between order statistics, i = (n-1)p (numpy default, R type 7).\n" +
      "  dur        n       P10       P25       med",
  );
  const at = new Map(measuredCurve.map((c) => [c.durationMinutes, c]));
  for (const t of SUB_HOUR_GRID) {
    // A duration the measured curve does not carry prints "absent", never 0 — the same rule
    // printCurves/printPerClass follow. Absence is a result.
    const c = at.get(t);
    console.log(
      c
        ? `  ${pad(t, 3)} ${pad(c.n, 8)} ${f4(c.p10)} ${f4(c.p25)} ${f4(c.median)}`
        : `  ${pad(t, 3)} ${pad("absent", 8)}   absent   absent   absent`,
    );
  }
}

/**
 * EBATT-442 Sprint 4 — the aggregate conservative curve (SPEC §4.4 item 2): the fallback P25
 * resolves an UNKNOWN construction class to. Same population, grid and percentile as the
 * per-class envelope, so the two tables in the record are directly comparable.
 *
 * Distinct from `printMeasuredPercentiles`, which reports the same population over
 * SUB_HOUR_GRID only and whose 6 rows are the table cited by
 * `EBATT-420-capacity-fraction-derivation.md` §6 — merged EBATT-420 output, deliberately left
 * byte-identical rather than re-gridded. Without this block the record's aggregate table is not
 * reproducible from the one command SPEC §3 item 1 tells a reviewer to run: the
 * measured-population P10 above 60 min is printed nowhere else.
 *
 * NOT repaired. This is the raw percentile per duration, and it is non-monotone on this capture
 * (10->15 and 45->60, both OPzV coverage artefacts). The record states the inversions rather
 * than smoothing them; ADR-016:475 forbids calling this divergence monotonic. Print-only: it
 * reads `measuredCurve` and changes no derivation.
 */
function printAggregateEnvelopeCurve(measuredCurve: CurvePoint[]): void {
  console.log(
    `\n=== AGGREGATE CONSERVATIVE CURVE (measured-and-anchorable population, 152 series; P${
      ENVELOPE_PERCENTILE * 100
    }; ENVELOPE_GRID) ===\n` +
      "  The unknown-class fallback. RAW — no monotone repair is applied here, unlike the\n" +
      "  per-class envelope below; this curve is non-monotone at 10->15 and 45->60.\n" +
      "  dur        n       P10",
  );
  const at = new Map(measuredCurve.map((c) => [c.durationMinutes, c]));
  for (const t of ENVELOPE_GRID) {
    // The grid is the axis, not the curve's own order: a duration the measured curve does not
    // carry prints "absent", never 0 — the same rule every other printer in this file follows.
    const c = at.get(t);
    console.log(
      c ? `  ${pad(t, 3)} ${pad(c.n, 8)} ${f4(c.p10)}` : `  ${pad(t, 3)} ${pad("absent", 8)}   absent`,
    );
  }
}

function printPerClass(perClass: DerivationResult["perClass"]): void {
  console.log(
    "\n=== PER-CLASS MEDIANS (anchorable population; class INFERRED from model_name, DP-37) ===\n" +
      `  dur  ${CLASSES.map((c) => pad(c, 16)).join("")}`,
  );
  for (const t of PER_CLASS_GRID) {
    // "absent" is a real result, not zero: OPzV carries no 5-minute row. One family's absence at
    // one duration must never drop the whole duration row or the other families.
    const cells = CLASSES.map((cls) => {
      const e = perClass.find((x) => x.cls === cls && x.durationMinutes === t);
      return pad(e ? `${e.median.toFixed(4)} (n=${e.n})` : "absent", 16);
    });
    console.log(`  ${pad(t, 3)}  ${cells.join("")}`);
  }
}

/** A cell as displayed: `bound (n=N,b)`, or `bound<-raw (n=N,b)` when the running-minimum
 *  repair moved it. The raw value is shown ONLY where it differs, so a reviewer can see the
 *  repair's per-cell effect without reading the source. */
const envelopeCellText = (e: EnvelopePoint): string => {
  const moved = e.raw !== null && e.bound !== e.raw;
  const value = moved ? `${e.bound.toFixed(4)}<-${(e.raw as number).toFixed(4)}` : e.bound.toFixed(4);
  return `${value} (n=${e.n},${e.basis[0]})`;
};

/**
 * EBATT-442 Sprint 1 — the conservative envelope, printed beneath the ratified medians so a
 * reviewer running the one documented command sees both artifacts and cannot conflate them.
 * Print-only: it reads `derive()`'s new field and changes no derivation.
 *
 * Sprint 2 adds the raw-vs-bound columns and the repaired-cell count. The count is printed
 * even when it is zero: a zero that is printed is evidence that the repair looked; a zero
 * that is silent is indistinguishable from a printer that forgot to.
 */
function printPerClassEnvelope(envelope: EnvelopePoint[]): void {
  // Column width follows the widest cell, so the table stays aligned whether or not any cell
  // carries the wider `bound<-raw` form.
  const width = Math.max(18, ...envelope.map((e) => envelopeCellText(e).length + 2));
  console.log(
    `\n=== PER-CLASS CONSERVATIVE ENVELOPE (measured-and-anchorable population; P${
      ENVELOPE_PERCENTILE * 100
    }; class INFERRED from model_name, DP-37) ===\n` +
      `  Kt is a DIVISOR (ieee485-section-walk.ts:84): a LOWER bound RAISES required capacity.\n` +
      `  basis: m = measured (n >= ${MIN_SERIES_FOR_ENVELOPE}), i = insufficient-n, c = constructed.\n` +
      `  bound = raw P${ENVELOPE_PERCENTILE * 100} after a running-minimum repair from the LONG end DOWN,\n` +
      `  chained over each class's PRESENT cells. Repair only ever moves a cell DOWNWARD, which\n` +
      `  RAISES required capacity; a repaired cell prints as bound<-raw.\n` +
      `  dur  ${CLASSES.map((c) => pad(c, width)).join("")}`,
  );
  for (const t of ENVELOPE_GRID) {
    // "absent" is a real result, not zero — the same rule printCurves/printPerClass follow.
    // OPzV carries no 5-minute row; Sprint 3 CONSTRUCTS that cell, which prints as (n=0,c).
    // The remaining five holes (OPzV at 10/45/90, ST/T12V at 360) stay absent.
    const cells = CLASSES.map((cls) => {
      const e = envelope.find((x) => x.cls === cls && x.durationMinutes === t);
      return pad(e ? envelopeCellText(e) : "absent", width);
    });
    console.log(`  ${pad(t, 3)}  ${cells.join("")}`);
  }
  // The denominator is the REPAIR-ELIGIBLE count, not `envelope.length`: a constructed cell has
  // no `raw`, so it was never a candidate for the repair and counting it would overstate what
  // the repair looked at.
  const eligible = envelope.filter((e) => e.raw !== null).length;
  const repaired = envelope.filter((e) => e.raw !== null && e.bound !== e.raw);
  console.log(
    repaired.length === 0
      ? `  Repair moved 0 of ${eligible} repair-eligible cells — the raw per-class percentile is already monotone on this capture.`
      : `  Repair moved ${repaired.length} of ${eligible} repair-eligible cells: ` +
          repaired
            .map(
              (e) =>
                `${e.cls}@${e.durationMinutes} ${(e.raw as number).toFixed(4)}->${e.bound.toFixed(4)}`,
            )
            .join(", "),
  );
  const flagged = envelope.filter((e) => e.basis !== "measured");
  console.log(
    flagged.length === 0
      ? "  No non-measured cells."
      : `  Non-measured cells (${flagged.length}): ` +
          flagged.map((e) => `${e.cls}@${e.durationMinutes}=${e.basis}`).join(", "),
  );
  // EBATT-442 Sprint 3 — the construction's own arithmetic, so "where did this number come
  // from" is answerable PER CELL from the one documented command, without reading the source.
  // The note is built from the live values, so this line cannot drift from the bound above it.
  const constructed = envelope.filter((e) => e.basis === "constructed");
  console.log(
    constructed.length === 0
      ? `  No constructed cells — the OPzV ${OPZV_CONSTRUCTION.durationMinutes}-minute cell is ABSENT because a guard in constructOpzvFiveMinute() refused (SPEC §5 Sprint 3 option D).`
      : constructed
          .map((e) => `  Construction ${e.cls}@${e.durationMinutes} = ${e.bound.toFixed(4)}: ${e.note}`)
          .join("\n"),
  );
}

// Guarded so importing this module (Sprint 2's test) has no CLI side-effect.
if (process.argv[1]?.includes("EBATT-420-capacity-fraction")) main();
