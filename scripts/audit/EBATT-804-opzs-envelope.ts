/**
 * EBATT-804 Sprint 1 — offline derivation of the OPzS (VLA) conservative Kt envelope.
 *
 * Usage: npx tsx scripts/audit/EBATT-804-opzs-envelope.ts
 *
 * OFFLINE: no database, no network, no arguments. It reads the committed EverExceed OPzS
 * discharge CSV by a plain relative path, so a reviewer on a clean checkout gets the same
 * numbers.
 *
 * The envelope is a P10 capacity fraction at each grid duration, over the series of
 * `docs/ops/everexceed-ingest/opzs-discharge.csv` that are BOTH measured (DR-SYN-001, via
 * `classifyDischargeSeries`) AND 480-minute-anchorable. `Kt` is a DIVISOR
 * (`ieee485-section-walk.ts:90`), so a LOWER fraction is the conservative (larger-battery)
 * direction, which is why the percentile is P10 and the repair only moves downward.
 *
 * Fraction: `fraction(t) = (amps(t) * t / 60) / (amps(480) * 480 / 60)`, normalised to each
 * series' OWN 480-minute row, never to `nominal_capacity_ah`. The ~2x amps offset EBATT-408
 * measured cancels in the ratio.
 *
 * Exclusions are a result, not a default: the 9 series the datasheet tier's own classifier
 * calls `unknown (not monotone)` are refused, and `2TS243000|1.7` has no 480-minute row
 * because the ingest audit removed it (OD-5: the CSV is read as committed, and no removed
 * value is restored).
 *
 * Amendment 3 supersedes SPEC §2.3/§4.2: the committed cell is the REPAIRED value (`bound`,
 * the same convention as `perClassEnvelope` at `EBATT-420-capacity-fraction.ts:382-420`),
 * with the RAW P10 kept alongside it as the audit trail. On this capture the raw curve is
 * strictly increasing, so the repair moves 0 cells.
 */
import { readFileSync } from "node:fs";
import { parseCsv } from "../../src/lib/import-export/csv-parser";
import {
  classifyDischargeSeries,
  type DischargePoint,
} from "../../src/lib/validation/synthetic-discharge";
import {
  ANCHOR_MINUTES,
  ENVELOPE_GRID,
  ENVELOPE_PERCENTILE,
  MIN_SERIES_FOR_ENVELOPE,
} from "./EBATT-420-capacity-fraction";

export const OPZS_DISCHARGE_CSV_PATH = "docs/ops/everexceed-ingest/opzs-discharge.csv";

/** One committed OPzS (VLA) envelope cell. `bound` is the repaired value; `raw` is the audit trail. */
export interface OpzsEnvelopeCell {
  durationMinutes: number;
  n: number;
  raw: number;
  bound: number;
  basis: "measured" | "insufficient-n";
}

export interface OpzsEnvelopeExclusion {
  /** `${model_name}|${Number(end_voltage_vpc)}` — 1.70 reads 1.7, as the provenance test keys it. */
  key: string;
  reason: "not-measured" | "no-480-row";
}

export interface OpzsEnvelopeDerivation {
  /** Ascending, 12 cells on this CSV. */
  cells: OpzsEnvelopeCell[];
  /** [45] on this CSV: the sheet has no 45-minute row. */
  absentDurations: number[];
  /** Retained (measured and 480-anchorable) series count; 190 on this CSV. */
  population: number;
  retainedKeys: string[];
  excluded: OpzsEnvelopeExclusion[];
  /** duration -> repaired value, every present cell. */
  repaired: Record<number, number>;
  /** Durations where `bound !== raw`; [] on this CSV. */
  repairedDurations: number[];
}

export interface OpzsCsvLoad {
  series: Map<string, DischargePoint[]>;
  rowCount: number;
  modelCount: number;
}

/**
 * Linear (inclusive) interpolation between order statistics: i = (n-1)p, interpolating between
 * floor(i) and ceil(i) — numpy's default, R type 7. PINNED, not incidental: nearest-rank and
 * lower-index methods deviate in the fourth decimal at these population sizes, so a
 * re-derivation under another method could not be reconciled with the committed record.
 *
 * Copied VERBATIM from `scripts/audit/EBATT-420-capacity-fraction.ts:178-185` (amendment 3):
 * it is not exported there, and two percentile conventions must not drift apart.
 */
function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** Read the committed CSV and group it into `${model}|${Number(vpc)}` series. */
export function loadOpzsCsv(csvPath: string = OPZS_DISCHARGE_CSV_PATH): OpzsCsvLoad {
  const { rows } = parseCsv(readFileSync(csvPath, "utf8"));
  const series = new Map<string, DischargePoint[]>();
  const models = new Set<string>();
  for (const row of rows) {
    models.add(row.model_name);
    const key = `${row.model_name}|${Number(row.end_voltage_vpc)}`;
    const points = series.get(key) ?? [];
    points.push({
      durationMinutes: Number(row.duration_minutes),
      amps: Number(row.amps),
    });
    series.set(key, points);
  }
  return { series, rowCount: rows.length, modelCount: models.size };
}

/** Pure: the whole derivation from a pre-grouped series map. */
export function envelopeFromSeries(series: Map<string, DischargePoint[]>): OpzsEnvelopeDerivation {
  const retained = new Map<string, Map<number, number>>();
  const excluded: OpzsEnvelopeExclusion[] = [];

  for (const [key, points] of series) {
    if (classifyDischargeSeries(points).provenance !== "measured") {
      excluded.push({ key, reason: "not-measured" });
      continue;
    }
    const anchor = points.find((p) => p.durationMinutes === ANCHOR_MINUTES);
    if (!anchor) {
      excluded.push({ key, reason: "no-480-row" });
      continue;
    }
    const reference = (anchor.amps * ANCHOR_MINUTES) / 60;
    const fractions = new Map<number, number>();
    for (const p of points) {
      fractions.set(p.durationMinutes, (p.amps * p.durationMinutes) / 60 / reference);
    }
    retained.set(key, fractions);
  }

  const ascending = [...ENVELOPE_GRID].sort((a, b) => a - b);
  const cells: OpzsEnvelopeCell[] = [];
  const absentDurations: number[] = [];
  for (const t of ascending) {
    const values: number[] = [];
    for (const fractions of retained.values()) {
      const v = fractions.get(t);
      if (v !== undefined) values.push(v);
    }
    // Absence, not zero: a grid duration no retained series carries is reported absent.
    if (values.length === 0) {
      absentDurations.push(t);
      continue;
    }
    const raw = percentile(values, ENVELOPE_PERCENTILE);
    cells.push({
      durationMinutes: t,
      n: values.length,
      raw,
      bound: raw,
      basis: values.length >= MIN_SERIES_FOR_ENVELOPE ? "measured" : "insufficient-n",
    });
  }

  // Running minimum from the LONG end down over the ascending PRESENT cells (the absent
  // 45 is skipped, never treated as 0). A repaired cell can only move downward, which lowers
  // Kt and raises required capacity. Seeded +Infinity so the anchor's own raw is the seed.
  let running = Number.POSITIVE_INFINITY;
  for (let i = cells.length - 1; i >= 0; i--) {
    running = Math.min(running, cells[i].raw);
    cells[i].bound = running;
  }

  const repaired: Record<number, number> = {};
  const repairedDurations: number[] = [];
  for (const cell of cells) {
    repaired[cell.durationMinutes] = cell.bound;
    if (cell.bound !== cell.raw) repairedDurations.push(cell.durationMinutes);
  }

  excluded.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    cells,
    absentDurations,
    population: retained.size,
    retainedKeys: [...retained.keys()].sort(),
    excluded,
    repaired,
    repairedDurations,
  };
}

/** Reads the committed CSV, groups into `${model}|${Number(vpc)}`, and calls envelopeFromSeries. */
export function deriveOpzsEnvelope(
  csvPath: string = OPZS_DISCHARGE_CSV_PATH,
): OpzsEnvelopeDerivation {
  return envelopeFromSeries(loadOpzsCsv(csvPath).series);
}

const pad = (x: number | string, w: number): string => String(x).padStart(w);
const f4 = (x: number): string => x.toFixed(6).padStart(10);

function main(): void {
  const { series, rowCount, modelCount } = loadOpzsCsv();
  const result = envelopeFromSeries(series);
  const measured = [...series.values()].filter(
    (points) => classifyDischargeSeries(points).provenance === "measured",
  ).length;
  const anchorable = [...series.values()].filter((points) =>
    points.some((p) => p.durationMinutes === ANCHOR_MINUTES),
  ).length;

  console.log(`EBATT-804 OPzS/VLA envelope derivation — source ${OPZS_DISCHARGE_CSV_PATH}`);
  console.log(`  rows ${rowCount}, models ${modelCount}, series ${series.size}`);
  console.log(
    `  population: ${series.size} series -> measured ${measured}, anchorable ${anchorable}, ` +
      `measured-and-anchorable ${result.population}`,
  );
  console.log(`  excluded ${result.excluded.length}:`);
  for (const e of result.excluded) console.log(`    ${e.key}  (${e.reason})`);

  console.log("");
  console.log("  duration |        n |        raw |      bound | basis");
  for (const t of [...ENVELOPE_GRID].sort((a, b) => a - b)) {
    const cell = result.cells.find((c) => c.durationMinutes === t);
    console.log(
      cell
        ? `  ${pad(t, 8)} | ${pad(cell.n, 8)} | ${f4(cell.raw)} | ${f4(cell.bound)} | ${cell.basis}`
        : `  ${pad(t, 8)} | ${pad("-", 8)} | ${pad("absent", 10)} | ${pad("-", 10)} | absent`,
    );
  }

  console.log("");
  console.log(
    `  Repair moved ${result.repairedDurations.length} of ${result.cells.length} cells` +
      (result.repairedDurations.length === 0
        ? " (raw curve strictly increasing; bound === raw everywhere)"
        : `: ${result.repairedDurations.join(", ")}`),
  );
  console.log("  Absent durations: " + (result.absentDurations.join(", ") || "none"));
  console.log("");
  console.log("  Paste-ready literal for Sprint 2's kt-class-envelope-resolve.ts:");
  console.log("  export const OPZS_ENVELOPE: readonly OpzsEnvelopePoint[] = [");
  for (const c of result.cells) {
    console.log(
      `    { durationMinutes: ${c.durationMinutes}, n: ${c.n}, raw: ${c.raw}, ` +
        `bound: ${c.bound}, basis: "${c.basis}" },`,
    );
  }
  console.log("  ];");
}

// Guarded so importing this module (the Sprint 1 test) has no CLI side-effect.
if (process.argv[1]?.includes("EBATT-804-opzs-envelope")) main();
