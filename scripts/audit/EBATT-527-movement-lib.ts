/**
 * EBATT-527 §4.3 — movement library: the request grid, a result -> Outcome, and what changed
 * between two stages. Pure (no engine, git, capture or I/O). Results are read structurally via
 * `StageResultLike`, never `selectionResultSchema` (S0's score has `designLife`, §6).
 */
import { APPLICATION_TYPES } from "../../src/lib/batteries/selection-schemas";
import type { SelectionInput } from "../../src/lib/batteries/selection-schemas";

/** §2.7. Every axis is declared here and nowhere else. */
export const GRID = {
  systemVoltages: [48, 110],
  capacitiesAh: [50, 100, 150, 200, 300, 500, 1000, 2000],
  durationsMin: [60, 240, 480],
  families: ["search", "workflow"],
  applicationTypes: [undefined, ...APPLICATION_TYPES],
  criticalities: [undefined, "critical"],
  maxResults: 5,
} as const;

export type Family = (typeof GRID.families)[number];

export interface GridRequest {
  /** "110|VRLA|200|240|workflow|substation|critical" — stable, human-readable, unique. */
  key: string;
  family: Family;
  input: SelectionInput;
}

/** Key label for an absent applicationType / criticality (D1). */
const NONE = "none";
const MINUTES_PER_HOUR = 60;

/** The §2.7 grid, nested voltage > chemistry > capacity > duration > family > applicationType >
 *  criticality (D2). Absent optional keys are omitted and `userId` never appears. Throws on an
 *  empty or duplicated chemistry list (a vacuous grid, or duplicate keys). */
export function buildRequestGrid(chemistries: readonly SelectionInput["chemistry"][]): GridRequest[] {
  if (chemistries.length === 0) throw new Error("buildRequestGrid: no chemistries (the grid would be empty)");
  if (new Set(chemistries).size !== chemistries.length) {
    throw new Error(`buildRequestGrid: duplicate chemistry in [${chemistries.join(", ")}]`);
  }
  const grid: GridRequest[] = [];
  for (const v of GRID.systemVoltages) for (const chemistry of chemistries) for (const c of GRID.capacitiesAh) {
    for (const t of GRID.durationsMin) for (const family of GRID.families) {
      for (const app of GRID.applicationTypes) for (const crit of GRID.criticalities) {
        const input: SelectionInput = {
          systemVoltage: v, chemistry, requiredCapacityAh: c, dischargeTimeMinutes: t, maxResults: GRID.maxResults,
          ...(family === "workflow" ? { peakCurrentA: (c * MINUTES_PER_HOUR) / t } : {}),
          ...(app ? { applicationType: app } : {}),
          ...(crit ? { criticality: crit } : {}),
        };
        grid.push({ key: [v, chemistry, c, t, family, app ?? NONE, crit ?? NONE].join("|"), family, input });
      }
    }
  }
  return grid;
}

/** One ranked entry, as every stage S0..LIVE shapes it. */
export interface RankedLike {
  battery: { id: number; product_range: string | null; model_name: string };
  score: { composite: number };
}

/** The fields every stage's SelectionResult shares, S0 through LIVE (S0's score also has
 *  designLife and S2+ adds voltageExclusions; neither is read here). */
export interface StageResultLike {
  recommendation: RankedLike | null;
  alternatives: RankedLike[];
  metadata: { candidatesEvaluated: number; candidatesFiltered: number; voltageConfigurationsConsidered: number[] };
}

export const NO_RECOMMENDATION = "(no recommendation)";
export const NO_RANGE = "(no product_range)";

/** One request's result under one stage, reduced to what §2.8 compares. */
export interface Outcome {
  key: string;
  top1: number | null;
  top1Range: string;
  top5: number[];
  top5Ranges: string[];
  top5Composites: number[];
}

/** Reduce a result to an Outcome, in `[recommendation, ...alternatives]` order, untruncated. */
export function summarise(key: string, result: StageResultLike): Outcome {
  const rec = result.recommendation;
  const ranked = [...(rec ? [rec] : []), ...result.alternatives];
  return {
    key,
    top1: rec?.battery.id ?? null,
    top1Range: rec ? (rec.battery.product_range ?? NO_RANGE) : NO_RECOMMENDATION,
    top5: ranked.map((r) => r.battery.id),
    top5Ranges: ranked.map((r) => r.battery.product_range ?? NO_RANGE),
    top5Composites: ranked.map((r) => r.score.composite),
  };
}

/** §2.8's counters between two stages over the same keys. */
export interface Movement {
  requests: number;
  top1Changed: number;
  rangeChanged: number;
  top5OrderChanged: number;
  top5SetChanged: number;
  newlyReached: number;
  lost: number;
  /** "before-range → after-range" over top-1 changes. */
  flows: Map<string, number>;
}

/** D3: pair two outcome lists by key in `left` order; throws naming a duplicate or missing key. */
function indexByKey(fn: string, sides: [string, string], left: readonly Outcome[], right: readonly Outcome[]): [Outcome, Outcome][] {
  const [lm, rm] = [left, right].map((outcomes, i) => {
    const map = new Map<string, Outcome>();
    for (const o of outcomes) {
      if (map.has(o.key)) throw new Error(`${fn}: duplicate key ${o.key} in ${sides[i]}`);
      map.set(o.key, o);
    }
    return map;
  });
  for (const k of lm.keys()) if (!rm.has(k)) throw new Error(`${fn}: key ${k} missing from ${sides[1]}`);
  for (const k of rm.keys()) if (!lm.has(k)) throw new Error(`${fn}: key ${k} missing from ${sides[0]}`);
  return left.map((o): [Outcome, Outcome] => [o, rm.get(o.key) ?? o]);
}

const idSet = (ids: readonly number[]): string => [...ids].sort((x, y) => x - y).join(",");

/** Throws when the two sides' key sets differ, naming the first missing key. */
export function compareOutcomes(before: readonly Outcome[], after: readonly Outcome[]): Movement {
  const m: Movement = { requests: before.length, top1Changed: 0, rangeChanged: 0,
    top5OrderChanged: 0, top5SetChanged: 0, newlyReached: 0, lost: 0, flows: new Map() };
  for (const [b, a] of indexByKey("compareOutcomes", ["before", "after"], before, after)) {
    if (b.top1 !== a.top1) {
      m.top1Changed++;
      const flow = `${b.top1Range} → ${a.top1Range}`;
      m.flows.set(flow, (m.flows.get(flow) ?? 0) + 1);
      if (b.top1 === null) m.newlyReached++;
      if (a.top1 === null) m.lost++;
    }
    if (b.top1Range !== a.top1Range) m.rangeChanged++;
    if (b.top5.join(",") !== a.top5.join(",")) m.top5OrderChanged++;
    if (idSet(b.top5) !== idSet(a.top5)) m.top5SetChanged++;
  }
  return m;
}

function rankingDiff(x: Outcome, y: Outcome): string | null {
  if (x.top1 !== y.top1) return `top1 ${x.top1} vs ${y.top1}`;
  if (x.top5.join(",") !== y.top5.join(",")) return `top5 [${x.top5.join(",")}] vs [${y.top5.join(",")}]`;
  const n = Math.max(x.top5Composites.length, y.top5Composites.length);
  for (let i = 0; i < n; i++) {
    const [p, q] = [x.top5Composites[i], y.top5Composites[i]];
    if (p !== q) return `composite[${i}] ${p} vs ${q}`;
  }
  return null;
}

/** Ids, order and composites equal for every key — RC-3 and RC-4's criterion. Strict `===`
 *  (composites are 2 dp in the engine); throws on unaligned key sets (D4). */
export function identicalRanking(a: readonly Outcome[], b: readonly Outcome[]): { equal: boolean; firstDiff?: string } {
  for (const [x, y] of indexByKey("identicalRanking", ["a", "b"], a, b)) {
    const diff = rankingDiff(x, y);
    if (diff !== null) return { equal: false, firstDiff: `${x.key}: ${diff}` };
  }
  return { equal: true };
}

/** Per range: top-1 and top-5 appearances, first-seen order (D5; `(no recommendation)` has top5 0). */
export function rangeTally(outcomes: readonly Outcome[]): Map<string, { top1: number; top5: number }> {
  const tally = new Map<string, { top1: number; top5: number }>();
  const entry = (range: string): { top1: number; top5: number } => {
    const e = tally.get(range) ?? { top1: 0, top5: 0 };
    tally.set(range, e);
    return e;
  };
  for (const o of outcomes) {
    entry(o.top1Range).top1++;
    for (const r of o.top5Ranges) entry(r).top5++;
  }
  return tally;
}
