/**
 * EBATT-408 Sprint 3 — duration-normalized read of the
 * `amps × duration ÷ nominal_capacity_ah` ratio (Question 1).
 *
 * Usage:  npx tsx scripts/audit/EBATT-408-ratio-basis.ts
 *
 * OFFLINE. Opens no database connection and takes no arguments; it reads
 * Sprint 1's committed production capture from disk. Its printed output is the
 * evidence Sprint 3 cites in docs/architecture-status/EBATT-408.md — numbers
 * must be taken from a real run of this script, never transcribed from a plan.
 *
 * WHY THIS EXISTS. Sprint 1's Q1a takes each battery's LONGEST row and Q1b
 * groups by (end_voltage_vpc, cell_count, nominal_voltage) over ALL rows, so
 * neither controls for duration. Delivered Ah rises with duration by physics —
 * that rise is the very signal the Sprint 2 detector uses to identify a
 * *measured* series — so the ratio rises with it too, and any grouping that
 * leaves duration free shows a wide band whether or not a systematic offset
 * exists. This re-reads the same capture with duration held fixed.
 *
 * Lithium is excluded throughout: its rows are `nominal_capacity_ah / (t/60)`
 * by construction (#702), so their ratio is exactly 1.0 at every duration and
 * says nothing about the workbook's column semantics.
 *
 * Exits non-zero if the export or a result set it needs is missing, so a silent
 * no-op cannot be mistaken for a clean run.
 */
import { readFileSync } from "node:fs";
import { MIN_POINTS_FOR_VERDICT } from "../../src/lib/validation/synthetic-discharge";

const EXPORT_PATH = "scripts/audit/data/EBATT-408-raw-output.json";

/** Inclusive upper edges (minutes) of the duration bands; the last band is open-ended. */
const DURATION_BAND_EDGES = [60, 480, 1440];

/** Reference durations (minutes). 600 ≈ the C10 basis this catalogue is mostly rated at. */
const REFERENCE_DURATIONS = [60, 600, 1440];

/** The C10-like reference the block-shape comparison is taken at. */
const BLOCK_SHAPE_REFERENCE = 600;

/**
 * A series contributes to a reference only when its nearest row sits within
 * this fraction of the target, so a series with no row near the reference is
 * omitted rather than misrepresented by a distant one.
 */
const REFERENCE_TOLERANCE = 0.34;

const MINUTES_PER_HOUR = 60;

interface Q5Row {
  id: number;
  model_name: string;
  chemistry: string;
  nominal_capacity_ah: number;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/** Q1a carries `cell_count` and `nominal_voltage`, which the Q5 export does not. */
interface Q1aRow {
  model_name: string;
  cell_count: number;
  nominal_voltage: number;
}

interface RatioPoint {
  seriesKey: string;
  endVoltageVpc: number;
  durationMinutes: number;
  ratio: number;
  /** "<cell_count> x <nominal_voltage>V", or "unknown" when Q1a omits the model. */
  blockLabel: string;
}

interface Capture {
  database: string;
  queries: Array<{ label: string; results: unknown[] }>;
}

/** Select a result set by LABEL, never by index. Throws so a silent no-op is impossible. */
function resultSet<T>(raw: Capture, labelPattern: RegExp, what: string): T[] {
  const found = raw.queries.find((q) => labelPattern.test(String(q.label ?? "")));
  if (!found || !Array.isArray(found.results)) {
    throw new Error(
      `No ${what} result set (label matching ${labelPattern}) found in ${EXPORT_PATH}. ` +
        `Cannot read the ratio without Sprint 1's export.`,
    );
  }
  console.log(`Source: "${found.label}" (${found.results.length} rows)`);
  return found.results as T[];
}

/**
 * model_name -> block shape, from Q1a. Verified 1:1 on this capture (88 models,
 * 0 conflicts); throws rather than silently picking one if that stops holding.
 */
function blockShapeByModel(q1a: Q1aRow[]): Map<string, string> {
  const byModel = new Map<string, string>();
  for (const r of q1a) {
    const label = `${r.cell_count} x ${r.nominal_voltage}V`;
    const seen = byModel.get(r.model_name);
    if (seen !== undefined && seen !== label) {
      throw new Error(`Model ${r.model_name} carries two block shapes (${seen}, ${label}).`);
    }
    byModel.set(r.model_name, label);
  }
  return byModel;
}

/** VRLA rows with a usable nameplate, carrying the ratio under test. */
function toRatioPoints(rows: Q5Row[], blockShapes: Map<string, string>): RatioPoint[] {
  return rows
    .filter((r) => r.chemistry === "VRLA" && r.nominal_capacity_ah > 0)
    .map((r) => ({
      seriesKey: `${r.id}|${r.end_voltage_vpc}`,
      endVoltageVpc: r.end_voltage_vpc,
      durationMinutes: r.duration_minutes,
      ratio: (r.amps * r.duration_minutes) / MINUTES_PER_HOUR / r.nominal_capacity_ah,
      blockLabel: blockShapes.get(r.model_name) ?? "unknown",
    }));
}

/**
 * Linear-interpolated quantile over an ascending array. At q = 0.5 this is the
 * average of the middle pair for an even count — the same median convention as
 * the SPEC §4.1 detector, so the two documents' statistics are comparable.
 */
function quantile(ascending: number[], q: number): number {
  if (ascending.length === 0) return NaN;
  const pos = (ascending.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? ascending[lo] : ascending[lo] + (ascending[hi] - ascending[lo]) * (pos - lo);
}

function fmt(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : "n/a";
}

function printTable(title: string, header: string[], rows: string[][]): void {
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const line = (cells: string[]): string =>
    cells.map((c, i) => (c ?? "").padEnd(widths[i])).join("  ").trimEnd();
  console.log("");
  console.log(`=== ${title} ===`);
  console.log(line(header));
  for (const r of rows) console.log(line(r));
}

/** `[label, n, min, ...quantiles, max]` for one population of ratios. */
function stats(label: string, values: number[], quantiles: number[]): string[] {
  const ascending = [...values].sort((a, b) => a - b);
  return [
    label,
    String(ascending.length),
    fmt(ascending[0]),
    ...quantiles.map((q) => fmt(quantile(ascending, q))),
    fmt(ascending[ascending.length - 1]),
  ];
}

function bandLabel(index: number): string {
  if (index === 0) return `<= ${DURATION_BAND_EDGES[0]} min`;
  if (index < DURATION_BAND_EDGES.length) {
    return `${DURATION_BAND_EDGES[index - 1] + 1}-${DURATION_BAND_EDGES[index]} min`;
  }
  return `> ${DURATION_BAND_EDGES[DURATION_BAND_EDGES.length - 1]} min`;
}

function bandIndex(durationMinutes: number): number {
  const edge = DURATION_BAND_EDGES.findIndex((e) => durationMinutes <= e);
  return edge === -1 ? DURATION_BAND_EDGES.length : edge;
}

/** Table 1 — the ratio's dependence on duration, which Sprint 1 left uncontrolled. */
function byDurationBand(points: RatioPoint[]): void {
  const rows: string[][] = [];
  for (let i = 0; i <= DURATION_BAND_EDGES.length; i++) {
    const inBand = points.filter((p) => bandIndex(p.durationMinutes) === i).map((p) => p.ratio);
    if (inBand.length > 0) rows.push(stats(bandLabel(i), inBand, [0.5]));
  }
  printTable(
    "1. VRLA ratio by duration band (duration NOT controlled)",
    ["band", "n", "min", "median", "max"],
    rows,
  );
}

/** One row per series: the row nearest `target`, or none when none is near enough. */
function nearestPerSeries(points: RatioPoint[], target: number): RatioPoint[] {
  const bySeries = new Map<string, RatioPoint[]>();
  for (const p of points) {
    bySeries.set(p.seriesKey, [...(bySeries.get(p.seriesKey) ?? []), p]);
  }
  const picked: RatioPoint[] = [];
  for (const series of bySeries.values()) {
    // A series shorter than the detector's verdict threshold is a point, not a curve.
    if (new Set(series.map((p) => p.durationMinutes)).size < MIN_POINTS_FOR_VERDICT) continue;
    const nearest = series.reduce((best, p) =>
      Math.abs(p.durationMinutes - target) < Math.abs(best.durationMinutes - target) ? p : best,
    );
    if (Math.abs(nearest.durationMinutes - target) / target <= REFERENCE_TOLERANCE) {
      picked.push(nearest);
    }
  }
  return picked;
}

/** Table 2 — the ratio with duration held fixed. This is Question 1's actual evidence. */
function atReferenceDuration(points: RatioPoint[]): void {
  const rows = REFERENCE_DURATIONS.map((target) =>
    stats(
      `~${target} min`,
      nearestPerSeries(points, target).map((p) => p.ratio),
      [0.25, 0.5, 0.75],
    ),
  );
  printTable(
    `2. VRLA ratio at fixed reference durations ` +
      `(nearest row per series, within ${REFERENCE_TOLERANCE * 100}%)`,
    ["reference", "n", "min", "p25", "median", "p75", "max"],
    rows,
  );
}

/** Table 3 — the direct test of whether Q1b's per-EODV floor structure is a duration artifact. */
function byEodvBand(points: RatioPoint[]): void {
  const eodvs = [...new Set(points.map((p) => p.endVoltageVpc))].sort((a, b) => a - b);
  const rows = eodvs.map((eodv) => {
    const inBand = points.filter((p) => p.endVoltageVpc === eodv);
    const durations = inBand.map((p) => p.durationMinutes).sort((a, b) => a - b);
    const ratios = inBand.map((p) => p.ratio).sort((a, b) => a - b);
    return [
      String(eodv),
      String(inBand.length),
      String(durations[0]),
      String(quantile(durations, 0.5)),
      String(durations[durations.length - 1]),
      fmt(ratios[0]),
      fmt(ratios[ratios.length - 1]),
    ];
  });
  printTable(
    "3. Duration range and ratio range per EODV (VRLA)",
    ["eodv", "n", "dur min", "dur median", "dur max", "ratio min", "ratio max"],
    rows,
  );
}

/**
 * Table 4 — the discriminator for the spec's second decision row. A per-cell vs
 * per-block basis difference would make the ratio scale with `cell_count`, so
 * the three block shapes should separate by a factor of 3-6. Duration is held
 * fixed at the C10-like reference so the comparison is between like populations.
 */
function byBlockShape(points: RatioPoint[], target: number): void {
  const atReference = nearestPerSeries(points, target);
  const shapes = [...new Set(atReference.map((p) => p.blockLabel))].sort();
  const rows = shapes.map((shape) =>
    stats(
      shape,
      atReference.filter((p) => p.blockLabel === shape).map((p) => p.ratio),
      [0.5],
    ),
  );
  printTable(
    `4. VRLA ratio at the ~${target} min reference, by block shape`,
    ["block", "n", "min", "median", "max"],
    rows,
  );
}

function main(): void {
  const raw = JSON.parse(readFileSync(EXPORT_PATH, "utf8")) as Capture;
  console.log(`EBATT-408 ratio basis (Question 1) — database ${raw.database}`);
  // Q5b's label also starts "Q5", so the \s in /^Q5\s/ is what excludes it.
  const q5 = resultSet<Q5Row>(raw, /^Q5\s/, "Q5");
  const q1a = resultSet<Q1aRow>(raw, /^Q1a/, "Q1a");
  const points = toRatioPoints(q5, blockShapeByModel(q1a));
  console.log(
    `VRLA rows with nominal_capacity_ah > 0: ${points.length} ` +
      `(of ${q5.length}; lithium excluded — its ratio is 1.0 by construction, #702)`,
  );
  byDurationBand(points);
  atReferenceDuration(points);
  byEodvBand(points);
  byBlockShape(points, BLOCK_SHAPE_REFERENCE);
}

main();
