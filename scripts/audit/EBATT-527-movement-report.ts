/**
 * EBATT-527 §4.4 — renders the report's generated block (sections 1–9, in §4.4 order) from one
 * run of scripts/audit/EBATT-527-recommendation-movement.ts. Pure: no engine, git or I/O.
 * Deterministic by construction (D5): every map is sorted count desc then key asc, tables walk
 * GRID axis order, and nothing time- or HEAD-dependent is rendered. Integers only; composites
 * are never rendered.
 */
import type { CatalogueCapture, Density } from "../lib/catalogue-d1";
import { SELECTOR_QUERY_LIMIT, SELECTOR_SCORING_CAP } from "../lib/catalogue-d1";
import { STAGES } from "../lib/stage-engines";
import type { Stage } from "../lib/stage-engines";
import { compareOutcomes, GRID, rangeTally } from "./EBATT-527-movement-lib";
import type { GridRequest, Movement, Outcome } from "./EBATT-527-movement-lib";

/** Density at S0 and LIVE for one (voltage, chemistry, capacity) — D4. */
export interface DensityRow {
  v: number;
  chemistry: string;
  c: number;
  S0: Density;
  LIVE: Density;
}

export interface RunContext {
  capture: CatalogueCapture;
  chemistries: { chemistry: string; rows: number }[];
  grid: readonly GridRequest[];
  outcomes: Map<Stage["id"], Outcome[]>;
  density: Map<string, DensityRow>;
  /** D1: first-parent commit at which the engine files last changed. */
  engineSha: string;
  vacuous: boolean;
  referenceSha: string;
  /** The RC-3 and RC-4 lines, without the PASS prefix. */
  verdicts: string[];
}

const FLOW_LIMIT = 15;
const SHORT_SHA = 12;
const NONE = "none";
const COUNTERS = ["requests", "top-1 changed", "range changed", "top-5 order changed",
  "top-5 set changed", "newly reached", "lost"];

type Cell = string | number;
type Pred = (r: GridRequest) => boolean;

/** A markdown table. Cells are escaped: a real product_range ("grid | Xtreme VR") contains a pipe. */
function table(head: readonly string[], rows: readonly Cell[][]): string[] {
  const row = (cells: readonly Cell[]): string => `| ${cells.map((c) => String(c).replace(/\|/g, "\\|")).join(" | ")} |`;
  return [row(head), `|${head.map(() => "---").join("|")}|`, ...rows.map(row)];
}

const yn = (b: boolean): string => (b ? "yes" : "no");
const counters = (m: Movement): number[] =>
  [m.requests, m.top1Changed, m.rangeChanged, m.top5OrderChanged, m.top5SetChanged, m.newlyReached, m.lost];
const byCountThenKey = <T>(entries: [string, T][], count: (v: T) => number): [string, T][] =>
  [...entries].sort((a, b) => count(b[1]) - count(a[1]) || a[0].localeCompare(b[0]));

/** Outcomes of `stage` restricted to grid requests matching `pred`, grouped through the grid map. */
function subset(ctx: RunContext, stage: Stage["id"], pred: Pred): Outcome[] {
  const keys = new Set(ctx.grid.filter(pred).map((r) => r.key));
  return (ctx.outcomes.get(stage) ?? []).filter((o) => keys.has(o.key));
}

const move = (ctx: RunContext, a: Stage["id"], b: Stage["id"], pred: Pred): Movement =>
  compareOutcomes(subset(ctx, a, pred), subset(ctx, b, pred));
const atV = (v: number): Pred => (r) => r.input.systemVoltage === v;

function provenance(ctx: RunContext): string[] {
  const chems = ctx.chemistries.map((c) => `${c.chemistry} ${c.rows}`).join(", ");
  const axes = [GRID.systemVoltages.length, ctx.chemistries.length, GRID.capacitiesAh.length, GRID.durationsMin.length,
    GRID.families.length, GRID.applicationTypes.length, GRID.criticalities.length];
  return ["### G1. Provenance", "", ...table(["item", "value"], [
    ["capture database", ctx.capture.database],
    ["capture capturedAt", ctx.capture.capturedAt],
    ["Q0a batteries (all tenant rows)", ctx.capture.batteries.length],
    ["Q0b discharge-rate rows", ctx.capture.rates.length],
    ["active tenant-ebatt rows by chemistry", chems],
    ["grid requests", `${axes.join(" × ")} = ${ctx.grid.length}`],
    ["engine calls (requests × stages)", ctx.grid.length * STAGES.length],
    ["engine files last changed (first-parent)", ctx.engineSha],
    ["RC-4 reference (S5)", ctx.referenceSha],
    ["RC-4", ctx.vacuous ? "vacuous" : "non-vacuous"],
  ])];
}

function stages(): string[] {
  return ["### G2. Stages", "", ...table(["stage", "commit", "item", "label"],
    STAGES.map((s) => [s.id, s.sha?.slice(0, SHORT_SHA) ?? "working tree", s.item, s.label]))];
}

function headline(ctx: RunContext): string[] {
  const out = ["### G3. Headline, S0 → LIVE"];
  for (const v of GRID.systemVoltages) {
    const rows = ctx.chemistries.flatMap(({ chemistry }) => GRID.families.map((f) => [chemistry, f,
      ...counters(move(ctx, "S0", "LIVE", (r) => atV(v)(r) && r.input.chemistry === chemistry && r.family === f))]));
    out.push("", `${v} V:`, "", ...table(["chemistry", "family", ...COUNTERS], rows));
  }
  return out;
}

function top1By(ctx: RunContext): string[] {
  const split = (label: string, pred: Pred): Cell[] => [label, ...GRID.systemVoltages.flatMap((v) => {
    const m = move(ctx, "S0", "LIVE", (r) => atV(v)(r) && pred(r));
    return [m.top1Changed, m.requests];
  })];
  const head = (first: string): string[] => [first, ...GRID.systemVoltages.flatMap((v) => [`${v} V top-1 changed`, `${v} V requests`])];
  const profiles = GRID.applicationTypes.flatMap((app) => GRID.criticalities.map((crit) =>
    split(`${app ?? NONE}|${crit ?? NONE}`, (r) => r.input.applicationType === app && r.input.criticality === crit)));
  const caps = GRID.capacitiesAh.map((c) => split(`${c} Ah`, (r) => r.input.requiredCapacityAh === c));
  return ["### G4. Top-1 changes S0 → LIVE, by profile and by capacity", "",
    ...table(head("applicationType|criticality"), profiles), "", ...table(head("capacity"), caps)];
}

function attribution(ctx: RunContext): string[] {
  const rows = STAGES.slice(1).flatMap((s, i) => GRID.systemVoltages.map((v) =>
    [`${STAGES[i].id} → ${s.id}`, s.item, `${v} V`, ...counters(move(ctx, STAGES[i].id, s.id, atV(v)))]));
  const whole = GRID.systemVoltages.map((v) => ["S0 → LIVE", "whole programme", `${v} V`, ...counters(move(ctx, "S0", "LIVE", atV(v)))]);
  rows.push(...whole);
  return ["### G5. Attribution per step", "", ...table(["step", "item", "voltage", ...COUNTERS], rows), "",
    "Per-step counts do not sum to S0 → LIVE: a pick can change and change back."];
}

function tallies(ctx: RunContext): string[] {
  const out = ["### G6. Range tallies, S0 against LIVE"];
  for (const v of GRID.systemVoltages) {
    const [before, after] = (["S0", "LIVE"] as const).map((id) => rangeTally(subset(ctx, id, atV(v))));
    const ranges = [...new Set([...before.keys(), ...after.keys()])];
    const get = (t: typeof before, r: string): { top1: number; top5: number } => t.get(r) ?? { top1: 0, top5: 0 };
    const rows = byCountThenKey(ranges.map((r): [string, number] => [r, get(before, r).top5 + get(after, r).top5]), (n) => n)
      .map(([r]) => {
        const [b, a] = [get(before, r), get(after, r)];
        return [r, b.top1, a.top1, a.top1 - b.top1, b.top5, a.top5, a.top5 - b.top5];
      });
    out.push("", `${v} V:`, "", ...table(["range", "top-1 S0", "top-1 LIVE", "top-1 Δ", "top-5 S0", "top-5 LIVE", "top-5 Δ"], rows));
  }
  return out;
}

function flows(ctx: RunContext): string[] {
  const all = byCountThenKey([...move(ctx, "S0", "LIVE", () => true).flows], (n) => n);
  const rest = all.length - FLOW_LIMIT;
  return ["### G7. Top-1 flows S0 → LIVE (all voltages)", "", ...table(["before range → after range", "top-1 changes"],
    all.slice(0, FLOW_LIMIT)), ...(rest > 0 ? ["", `…${rest} more`] : [])];
}

function density(ctx: RunContext): string[] {
  const rows = [...ctx.density.values()];
  const cells = rows.map((d) => [`${d.v} V`, d.chemistry, d.c, d.S0.inWindow, yn(d.S0.limitBinds),
    d.S0.compatible, d.LIVE.compatible, yn(d.S0.sliceBinds), yn(d.LIVE.sliceBinds), yn(d.S0.boundaryTie), yn(d.LIVE.boundaryTie)]);
  const ties = rows.filter((d) => d.S0.boundaryTie || d.LIVE.boundaryTie).map((d) => `${d.v} V ${d.chemistry} ${d.c} Ah`);
  const maxima = ctx.chemistries.map(({ chemistry, rows: active }) => [chemistry, active,
    Math.max(...rows.filter((d) => d.chemistry === chemistry).map((d) => d.S0.inWindow)), SELECTOR_QUERY_LIMIT]);
  return [`### G8. Density (limit ${SELECTOR_QUERY_LIMIT}, scoring cap ${SELECTOR_SCORING_CAP})`, "",
    ...table(["voltage", "chemistry", "capacity Ah", "inWindow", "limitBinds", "compatible S0", "compatible LIVE",
      "sliceBinds S0", "sliceBinds LIVE", "boundaryTie S0", "boundaryTie LIVE"], cells), "",
    ...table(["chemistry", "active rows", "max inWindow", "limit"], maxima), "",
    `Boundary ties: ${ties.length > 0 ? ties.join(", ") : "none"}`];
}

function verdicts(ctx: RunContext): string[] {
  return ["### G9. Verdicts", "", ...ctx.verdicts.map((v) => `- ${v}`)];
}

/** The generated block, sections 1–9 (§4.4 order), as lines. */
export function renderBlock(ctx: RunContext): string[] {
  return [provenance(ctx), stages(), headline(ctx), top1By(ctx), attribution(ctx), tallies(ctx), flows(ctx),
    density(ctx), verdicts(ctx)].flatMap((section) => ["", ...section]).concat([""]);
}
