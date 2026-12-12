/**
 * EBATT-419 Sprint 1 — offline re-derivation of the sub-hour VRLA capacity-fraction floor from
 * EBATT-408's committed production capture (P20, #700).
 *
 * Usage:  npx tsx scripts/audit/EBATT-419-sub-hour-floor.ts
 *
 * OFFLINE: no database connection, no network, no arguments — it reads a capture already tracked
 * on origin/main. Its printed output is the evidence Sprint 2 commits and Sprint 3 encodes; those
 * numbers must come from a real run, never transcribed from a plan. Exits non-zero if the export,
 * its Q5 result set or the expected 152-series population is missing, so a silent no-op cannot be
 * mistaken for a clean run. Sprint 1 REPORTS ONLY: choosing a cut is Sprint 2's job and encoding
 * the table is Sprint 3's.
 */
import { readFileSync } from "node:fs";
import {
  classifyDischargeSeries,
  type DischargePoint,
} from "../../src/lib/validation/synthetic-discharge";

const EXPORT_PATH = "scripts/audit/data/EBATT-408-raw-output.json";
const ANCHOR_MINUTES = 480;
/** SPEC §5 step 4 gate: a different count means the capture changed and every figure in SPEC §2.2
 *  describes a population that no longer exists. Never lower it to make a run pass. */
const EXPECTED_POPULATION = 152;
const GRID = [5, 10, 15, 30, 45, 60];
/** The floor's own durations. 60 is a reference row only — D1 fixes a strict `<` boundary. */
const SUB_HOUR_GRID = [5, 10, 15, 30, 45];
/** SPEC §2.2's starting point (plan rev 10 §7 P20) as [n, P10]. NOT ground truth: §2.2 rules that
 *  Sprint 1's derived numbers win and the difference is recorded. */
const SPEC_2_2: Record<number, [number, number]> = {
  5: [84, 0.1336], 10: [84, 0.2315], 15: [113, 0.1698],
  30: [113, 0.2955], 45: [113, 0.4088], 60: [113, 0.4879],
};

interface Q5Row { model_name: string; chemistry: string; end_voltage_vpc: number; duration_minutes: number; amps: number }
/** `amps` maps duration_minutes -> amps at this series' fixed EODV. */
interface Series { modelName: string; points: DischargePoint[]; amps: Map<number, number> }
interface Stats { n: number; p10: number; p25: number; med: number; p75: number }

const f4 = (x: number): string => x.toFixed(4).padStart(8);
const pad = (x: number | string, w: number): string => String(x).padStart(w);

/**
 * Linear (inclusive) interpolation between order statistics: i = (n-1)p, interpolating between
 * floor(i) and ceil(i) — numpy's default, R type 7. PINNED, not incidental: nearest-rank and
 * lower-index methods deviate in the fourth decimal at n = 113, so a re-derivation under another
 * method could not be reconciled with Sprint 2's committed record.
 */
function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/**
 * Capacity fraction at duration t: [amps(t) * t/60] / [amps(480) * 480/60] — the /60 factors
 * cancel. P20.a: ratios INSIDE the amps column at a fixed EODV only. NEVER divide by
 * nominal_capacity_ah — EBATT-408 §3/§4 finds `amps` carries a systematic ~2x offset against
 * nameplate, so dividing by nameplate imports that offset whole and silently invalidates the
 * floor. Normalising each product to its own long-duration row cancels it instead.
 */
function fraction(s: Series, t: number): number | undefined {
  const a = s.amps.get(t);
  const anchor = s.amps.get(ANCHOR_MINUTES);
  if (a === undefined || anchor === undefined) return undefined;
  return (a * t) / (anchor * ANCHOR_MINUTES);
}

/** One generic table serving cuts A and B, the OPzV split and the insensitivity check. `n` prints
 *  on every row: it varies by duration, and that variance is the subject of the verdict below. */
function printPercentileTable(label: string, population: Series[]): Map<number, Stats> {
  const out = new Map<number, Stats>();
  console.log(`\n${label}\n  dur      n      P10      P25   median      P75      IQR`);
  for (const t of GRID) {
    const v = population.map((s) => fraction(s, t)).filter((x): x is number => x !== undefined);
    if (v.length === 0) continue;
    const st: Stats = { n: v.length, p10: percentile(v, 0.1), p25: percentile(v, 0.25), med: percentile(v, 0.5), p75: percentile(v, 0.75) };
    out.set(t, st);
    console.log(`  ${pad(t, 3)} ${pad(st.n, 6)} ${f4(st.p10)} ${f4(st.p25)} ${f4(st.med)} ${f4(st.p75)} ${f4(st.p75 - st.p25)}`);
  }
  return out;
}

/** A capacity fraction must RISE with duration: D3 log-interpolates THROUGH these grid points, so
 *  a falling pair yields a non-physical floor curve. */
function verdict(label: string, curve: Array<[number, number]>): void {
  const bad: string[] = [];
  for (let i = 1; i < curve.length; i++) {
    if (curve[i][1] < curve[i - 1][1]) bad.push(`${curve[i - 1][0]}->${curve[i][0]} min (${curve[i - 1][1].toFixed(4)} -> ${curve[i][1].toFixed(4)})`);
  }
  console.log(bad.length
    ? `  VERDICT ${label}: NON-MONOTONE — P10 FALLS at ${bad.join("; ")}`
    : `  VERDICT ${label}: monotone (P10 non-decreasing over ${curve.length} grid durations)`);
}

function p10Curve(stats: Map<number, Stats>): Array<[number, number]> {
  return GRID.filter((t) => stats.has(t)).map((t): [number, number] => [t, stats.get(t)!.p10]);
}

function loadSeries(): Series[] {
  const raw = JSON.parse(readFileSync(EXPORT_PATH, "utf8")) as {
    database: string;
    queries: Array<{ index: number; label: string; results: Q5Row[] }>;
  };
  // Select by label, never by index: a sibling Q5b set exists and index selection would silently
  // catch it (EBATT-408-classify.ts:56's idiom).
  const q5 = raw.queries.find((q) => /^Q5\s/.test(String(q.label ?? "")));
  if (!q5 || !Array.isArray(q5.results)) throw new Error(`No Q5 result set (label matching /^Q5\\s/) found in ${EXPORT_PATH}.`);
  console.log(`EBATT-419 sub-hour VRLA capacity-fraction floor — database ${raw.database}\nSource: ${EXPORT_PATH}, Q5 "${q5.label}" (${q5.results.length} rows)\nAnchor: each series' own ${ANCHOR_MINUTES}-minute row (DP-40 basis, stated, not a ruling)`);

  const grouped = new Map<string, Series>();
  // P20.c: VRLA only. Lithium rows are nominal_capacity_ah / (t/60) by construction (#702) and
  // would return exactly 1.0 at every duration.
  for (const row of q5.results.filter((r) => r.chemistry === "VRLA")) {
    // SPEC §5 step 2 keys by (model_name, end_voltage_vpc). Equivalent to EBATT-408-classify.ts:66's
    // `id` keying on this capture — 77 distinct ids vs 77 distinct model_names, 1:1, identical
    // partition — so the divergence from the sibling script is a difference of form, not a defect.
    const key = `${row.model_name}|${row.end_voltage_vpc}`;
    const s = grouped.get(key) ?? { modelName: row.model_name, points: [] as DischargePoint[], amps: new Map<number, number>() };
    s.points.push({ durationMinutes: row.duration_minutes, amps: row.amps });
    s.amps.set(row.duration_minutes, row.amps);
    grouped.set(key, s);
  }
  return [...grouped.values()];
}

/** Cuts A, B and C with a monotonicity verdict each (SPEC §5 step 6 plus the plan's §3.1
 *  expansion). Returns cut A's statistics for the sections that follow. */
function reportCuts(population: Series[]): Map<number, Stats> {
  // Cut A: SPEC §5 step 6 read literally — percentiles per duration over whichever of the 152
  // series carry that duration. The population CHANGES per duration (see the n column), which is
  // what makes this cut non-monotone.
  const statsA = printPercentileTable("=== CUT A — per-duration (SPEC §5 step 6 as written), all 152 series ===", population);
  verdict("cut A", p10Curve(statsA));

  // Cut B: one common population throughout. Monotone with every value measured, but it discards
  // series and is LESS conservative at 15/30 min.
  const statsB = printPercentileTable(
    `=== CUT B — common population (series carrying all of ${SUB_HOUR_GRID.join("/")} min) ===`,
    population.filter((s) => SUB_HOUR_GRID.every((t) => s.amps.has(t))),
  );
  verdict("cut B", p10Curve(statsB));

  // Cut C: cut A's P10 with a running minimum applied from the long end down. Monotone and
  // maximally conservative, but a value borrowed from a longer duration is CONSTRUCTED and must
  // never be presented as measured.
  console.log("\n=== CUT C — conservative monotone envelope (running min of cut A's P10, long end down) ===\n  dur      P10   source");
  const cutC: Array<[number, number]> = [];
  let running = Infinity;
  for (const t of [...GRID].reverse()) {
    const p10 = statsA.get(t)?.p10;
    if (p10 === undefined) continue;
    running = Math.min(running, p10);
    cutC.unshift([t, running]);
  }
  for (const [t, v] of cutC) {
    const measured = Math.abs(v - (statsA.get(t)?.p10 ?? NaN)) < 1e-12;
    console.log(`  ${pad(t, 3)} ${f4(v)}   ${measured ? "measured at this duration" : "CONSTRUCTED (borrowed from a longer duration)"}`);
  }
  verdict("cut C", cutC);
  console.log("  NOTE: Sprint 1 does not choose between A, B and C. Sprint 2 chooses and justifies.");
  return statsA;
}

/** OPzV split (P20.d) and insensitivity check (P20.b). Construction class is NOT a stored field
 *  (DP-37); the only signal is the model_name prefix, so the split is an INFERENCE from the part
 *  number, not a database fact. */
function reportFamiliesAndSensitivity(population: Series[], statsA: Map<number, Stats>): void {
  const opzv = population.filter((s) => /OPzV/i.test(s.modelName));
  const nonOpzv = population.filter((s) => !/OPzV/i.test(s.modelName));
  const opzvDurs = [...new Set(opzv.flatMap((s) => [...s.amps.keys()]))].filter((t) => GRID.includes(t)).sort((a, b) => a - b);
  console.log(`\n=== OPzV / non-OPzV SPLIT (P20.d) ===\n  Family assigned by /OPzV/i on model_name: an INFERENCE from the part number (DP-37), not a\n  stored construction-class field.\n  OPzV: ${opzv.length} series / ${new Set(opzv.map((s) => s.modelName)).size} models; non-OPzV: ${nonOpzv.length} series / ${new Set(nonOpzv.map((s) => s.modelName)).size} models`);
  const statsO = printPercentileTable("  --- OPzV ---", opzv);
  const statsN = printPercentileTable("  --- non-OPzV ---", nonOpzv);
  const nJump = (statsA.get(15)?.n ?? 0) - (statsA.get(5)?.n ?? 0);
  const sameSet = nJump === opzv.length
    ? "equal — the OPzV entrants are the population change behind cut A's non-monotonicity."
    : "different — the population change is not solely the OPzV family.";
  console.log(`  Cut A's series count rises by ${nJump} from 5 to 15 min; the OPzV family is ${opzv.length} series carrying\n  grid durations ${opzvDurs.join("/")} min only. Those counts are ${sameSet}`);

  console.log(`\n=== INSENSITIVITY CHECK (P20.b) ===\n  How far the chosen P10 floor moves under a different percentile or population.\n  A blank cell means that population carries no row at that duration (the OPzV family has only\n  15/30/60), NOT a zero. The two axes are INDEPENDENT: a missing family row must never suppress\n  the percentile columns, or 5, 10 and 45 min — three of the five durations the floor is derived\n  for — would silently lose their sensitivity figures.\n  dur  P25-P10  med-P10  OPzV_P10  nonOPzV_P10   OPzV-nonOPzV`);
  for (const t of GRID) {
    const a = statsA.get(t);
    if (!a) continue;
    const o = statsO.get(t);
    const n = statsN.get(t);
    const blank = " ".repeat(8);
    const diff = o && n ? f4(o.p10 - n.p10) : blank;
    console.log(`  ${pad(t, 3)} ${f4(a.p25 - a.p10)} ${f4(a.med - a.p10)} ${o ? f4(o.p10) : blank} ${n ? f4(n.p10) : blank} ${diff}`);
  }
  console.log("  The amps offset against nameplate is duration-DEPENDENT (1.237 / 2.018 / 2.288), part of which\n  is real physics, so it must NOT be assumed purely multiplicative. NO conversion factor is named\n  here — EBATT-408 §5 deliberately declined to name one.");
}

/** SPEC §2.2's divergence, printed explicitly (§2.2's own rule: Sprint 1's numbers win and the
 *  difference is recorded) so Sprint 2 cannot silently transcribe the plan's figure. */
function reportDivergence(statsA: Map<number, Stats>): void {
  console.log("\n=== DIVERGENCE FROM SPEC §2.2 (starting point, not ground truth) ===\n  dur  spec_n  spec_P10  derived_n  derived_P10  verdict");
  for (const t of GRID) {
    const a = statsA.get(t);
    const spec = SPEC_2_2[t];
    if (!a || !spec) continue;
    const ok = spec[0] === a.n && Math.abs(spec[1] - a.p10) < 5e-5;
    console.log(`  ${pad(t, 3)} ${pad(spec[0], 6)} ${f4(spec[1])} ${pad(a.n, 10)} ${f4(a.p10)}  ${ok ? "match" : "DIVERGES"}`);
  }
  console.log("  Cause of the 45-min divergence: only series carrying a 45-minute row can contribute to it, so\n  SPEC §2.2's n=113 is unattainable at that duration on this population. §2.2 rules that Sprint 1's\n  numbers win; Sprint 2 records the difference.");
}

function main(): void {
  const all = loadSeries();
  const anchorable = all.filter((s) => s.amps.has(ANCHOR_MINUTES));
  const below = all.filter((s) => [...s.amps.keys()].every((t) => t < ANCHOR_MINUTES));
  const above = all.filter((s) => [...s.amps.keys()].every((t) => t > ANCHOR_MINUTES));
  // Imported, never reimplemented — synthetic-discharge.ts:10-13 exists to keep exactly one copy
  // of this predicate.
  const population = anchorable.filter((s) => classifyDischargeSeries(s.points).provenance === "measured");
  console.log(`\n=== POPULATION ===\nVRLA series: ${all.length}\nAnchorable (carry a ${ANCHOR_MINUTES}-min row): ${anchorable.length}\nEntirely below ${ANCHOR_MINUTES} min: ${below.length}   entirely above: ${above.length}   straddling: ${all.length - anchorable.length - below.length - above.length}\nMEASURED-AND-ANCHORABLE (the floor's population): ${population.length}`);
  if (population.length !== EXPECTED_POPULATION) {
    throw new Error(`Population is ${population.length}, expected ${EXPECTED_POPULATION}. The capture changed; SPEC §2.2's figures describe a population that no longer exists. STOP — do not lower this gate.`);
  }

  const statsA = reportCuts(population);
  reportFamiliesAndSensitivity(population, statsA);
  reportDivergence(statsA);
}

main();
