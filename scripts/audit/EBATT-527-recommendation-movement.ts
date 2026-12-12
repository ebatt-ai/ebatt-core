/**
 * EBATT-527 §4.4 — the recommendation-movement runner. Replays every stage engine (S0…LIVE,
 * scripts/lib/stage-engines.ts) over the §2.7 grid against the committed catalogue capture,
 * checks RC-1…RC-5, and renders the report's generated block
 * (scripts/audit/EBATT-527-movement-report.ts).
 *
 *   npx tsx scripts/audit/EBATT-527-recommendation-movement.ts           # RC lines + block to stdout
 *   npx tsx scripts/audit/EBATT-527-recommendation-movement.ts --write   # …and replace the block in the report
 *   npx tsx scripts/audit/EBATT-527-recommendation-movement.ts --check   # exit 1 if the committed block differs
 *
 * Offline: git objects and the committed capture only — no network, no D1, no wrangler.
 * `RC-*` lines are NOT §8.A legs and are not counted by `.github/ra-floor.json`. Any FAIL
 * exits 1 and writes nothing. The block is deterministic: no run timestamp, no HEAD SHA.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BATTERY_CHEMISTRIES } from "../../src/lib/batteries/schemas";
import type { SelectionInput } from "../../src/lib/batteries/selection-schemas";
import {
  createCatalogueD1, densityOf, loadCatalogueCapture, SELECTOR_QUERY_LIMIT,
} from "../lib/catalogue-d1";
import type { CatalogueCapture, Density } from "../lib/catalogue-d1";
import { loadStageEngine, STAGES } from "../lib/stage-engines";
import type { Stage } from "../lib/stage-engines";
import { buildRequestGrid, identicalRanking, summarise } from "./EBATT-527-movement-lib";
import type { GridRequest, Outcome, StageResultLike } from "./EBATT-527-movement-lib";
import { renderBlock } from "./EBATT-527-movement-report";
import type { DensityRow, RunContext } from "./EBATT-527-movement-report";

const CAPTURE_PATH = "scripts/audit/data/EBATT-527-catalogue-capture.json";
const REPORT_PATH = "docs/selector-integrity-movement-2026-09.md";
const BEGIN = "<!-- EBATT-527:BEGIN GENERATED -->";
const END = "<!-- EBATT-527:END GENERATED -->";
const ENGINE_FILES = ["src/lib/batteries/selection-engine.ts", "src/lib/batteries/selection-schemas.ts"];
const NEUTRAL_PAIRS: readonly [Stage["id"], Stage["id"], string][] = [
  ["S1", "S2", "EBATT-509:582"],
  ["S4", "S5", "EBATT-524:48"],
];
const TENANT = "ebatt";
const MAX_MISMATCHES_SHOWN = 5;
const RC5_EXPECTED: Partial<Record<Stage["id"], string>> = { S0: "2", S1: "2, 3.2, 6, 12" };
const RC5_VOLTAGE = 110;

function stageOf(id: Stage["id"]): Stage {
  const stage = STAGES.find((s) => s.id === id);
  if (!stage) throw new Error(`no stage ${id} in STAGES`);
  return stage;
}

/** The P05 reference SHA, from STAGES (never retyped). */
const REFERENCE_SHA = stageOf("S5").sha as string;

/** D3: distinct active tenant-`ebatt` chemistries with row counts, validated against the API enum. */
export function activeChemistries(capture: CatalogueCapture): { chemistry: SelectionInput["chemistry"]; rows: number }[] {
  const counts = new Map<string, number>();
  for (const b of capture.batteries) {
    if (b.tenant_id === TENANT && b.deactivated_at === null) counts.set(b.chemistry, (counts.get(b.chemistry) ?? 0) + 1);
  }
  return [...counts.keys()].sort((a, b) => a.localeCompare(b)).map((chemistry) => {
    if (!(BATTERY_CHEMISTRIES as readonly string[]).includes(chemistry)) {
      throw new Error(`capture chemistry "${chemistry}" is not in BATTERY_CHEMISTRIES; the API would reject it`);
    }
    return { chemistry: chemistry as SelectionInput["chemistry"], rows: counts.get(chemistry) ?? 0 };
  });
}

interface Measurement {
  outcomes: Map<Stage["id"], Outcome[]>;
  density: Map<string, DensityRow>;
  mismatches: string[];
  mismatchCount: number;
  checked: number;
  /** RC-5: distinct voltageConfigurationsConsidered at 110 V, per stage. */
  volts110: Map<Stage["id"], Set<string>>;
}

/** RC-2 for one result: the engine's counters against the catalogue-only density. */
function checkDensity(m: Measurement, stage: Stage, req: GridRequest, result: StageResultLike, d: Density): void {
  const volts = result.metadata.voltageConfigurationsConsidered;
  const evaluated = volts.length === 0 ? 0 : Math.min(d.inWindow, SELECTOR_QUERY_LIMIT);
  const { candidatesEvaluated: ev, candidatesFiltered: fl } = result.metadata;
  m.checked++;
  if (ev === evaluated && fl === d.compatible) return;
  m.mismatchCount++;
  if (m.mismatches.length < MAX_MISMATCHES_SHOWN) {
    m.mismatches.push(`${stage.id} ${req.key}: evaluated ${ev} vs ${evaluated}, filtered ${fl} vs ${d.compatible}`);
  }
}

function recordDensity(m: Measurement, stage: Stage, req: GridRequest, d: Density): void {
  if (stage.id !== "S0" && stage.id !== "LIVE") return;
  const { systemVoltage: v, chemistry, requiredCapacityAh: c } = req.input;
  const key = `${v}|${chemistry}|${c}`;
  const row = m.density.get(key) ?? { v, chemistry, c, S0: d, LIVE: d };
  row[stage.id] = d;
  m.density.set(key, row);
}

/** The spec's "Key function": every stage over the whole grid, RC-2 checked per result. */
async function measure(capture: CatalogueCapture, grid: readonly GridRequest[]): Promise<Measurement> {
  const d1 = createCatalogueD1(capture);
  const m: Measurement = { outcomes: new Map(), density: new Map(), mismatches: [], mismatchCount: 0, checked: 0, volts110: new Map() };
  for (const stage of STAGES) {
    const select = await loadStageEngine(stage);
    const rows: Outcome[] = [];
    const volts = new Set<string>();
    for (const req of grid) {
      const result = (await select(d1, TENANT, req.input)) as unknown as StageResultLike;
      const considered = result.metadata.voltageConfigurationsConsidered;
      const d = densityOf(capture, req.input, considered);
      checkDensity(m, stage, req, result, d);
      recordDensity(m, stage, req, d);
      if (req.input.systemVoltage === RC5_VOLTAGE) volts.add(considered.join(", "));
      rows.push(summarise(req.key, result));
    }
    m.outcomes.set(stage.id, rows);
    m.volts110.set(stage.id, volts);
  }
  return m;
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** D1: the first-parent commit at which the engine files last changed; vacuity by content. */
function engineProvenance(): { sha: string; vacuous: boolean } {
  const sha = git("log", "-1", "--first-parent", "--format=%H", "HEAD", "--", ...ENGINE_FILES);
  const vacuous = spawnSync("git", ["diff", "--quiet", REFERENCE_SHA, "--", ...ENGINE_FILES], { stdio: "ignore" }).status === 0;
  return { sha, vacuous };
}

interface RcResult { lines: string[]; failed: boolean; verdicts: string[] }

function line(rc: RcResult, pass: boolean, text: string, detail: string): string {
  const out = pass ? `PASS  ${text}` : `FAIL  ${text} — ${detail}`;
  rc.lines.push(out);
  if (!pass) rc.failed = true;
  return pass ? text : `${text} — ${detail}`;
}

/** RC-2…RC-5 (RC-1 is the capture load in `run`). One line each, in order. */
function rcChecks(m: Measurement, n: number, prov: { sha: string; vacuous: boolean }, rc: RcResult): void {
  const outcomes = (id: Stage["id"]): Outcome[] => m.outcomes.get(id) ?? [];
  line(rc, m.mismatchCount === 0,
    `RC-2 density cross-check: ${m.checked} stage×request results match min(inWindow, ${SELECTOR_QUERY_LIMIT}) and compatible`,
    `${m.mismatchCount} mismatches; first: ${m.mismatches.join("; ")}`);
  const diffs = NEUTRAL_PAIRS.map(([a, b, cite]) => ({ a, b, cite, r: identicalRanking(outcomes(a), outcomes(b)) }));
  const pairs = diffs.map(({ a, b, cite }) => `${a}≡${b} (${cite})`).join(", ");
  rc.verdicts.push(line(rc, diffs.every((d) => d.r.equal),
    `RC-3 ranking-neutral claims hold over ${n} requests: ${pairs}`,
    diffs.filter((d) => !d.r.equal).map((d) => `${d.a}→${d.b} (${d.cite}) first differs at ${d.r.firstDiff}`).join("; ")));
  // RC-4's claim is about requests that supply NO peak current requirement; the
  // requirement-bearing (`workflow`) family is exactly what EBATT-956 deliberately
  // moves. Narrow the compared arrays to the `search` family rather than weakening
  // the claim.
  const noRequirement = (outcomes: readonly Outcome[]): Outcome[] =>
    outcomes.filter((o) => o.key.split("|")[4] === "search");
  const s5NoRequirement = noRequirement(outcomes("S5"));
  const liveNoRequirement = noRequirement(outcomes("LIVE"));
  const live = identicalRanking(s5NoRequirement, liveNoRequirement);
  const word = prov.vacuous
    ? `vacuous — engine files unchanged since ${REFERENCE_SHA.slice(0, 8)}`
    : `non-vacuous — engine files last changed at ${prov.sha}`;
  rc.verdicts.push(line(rc, live.equal, `RC-4 S5≡LIVE over ${s5NoRequirement.length} no-requirement requests (ranking unmoved since P05): ${word}`,
    `first differs at ${live.firstDiff}`));
  const observed = (id: Stage["id"]): string => [...(m.volts110.get(id) ?? [])].sort().map((s) => `[${s}]`).join(" ");
  const rc5 = Object.entries(RC5_EXPECTED).every(([id, want]) => observed(id as Stage["id"]) === `[${want}]`);
  line(rc, rc5, `RC-5 stages are distinct engines: at ${RC5_VOLTAGE} V every S0 result considers [${RC5_EXPECTED.S0}] and every S1 result [${RC5_EXPECTED.S1}]`,
    `observed S0 ${observed("S0")}, S1 ${observed("S1")}`);
}

/** D6: the marker-delimited region of the report, as line indexes. Throws naming a missing marker. */
function markers(lines: readonly string[]): { begin: number; end: number } {
  const begin = lines.indexOf(BEGIN);
  const end = lines.indexOf(END);
  if (begin < 0) throw new Error(`${REPORT_PATH}: marker missing: ${BEGIN}`);
  if (end < 0 || end < begin) throw new Error(`${REPORT_PATH}: marker missing after BEGIN: ${END}`);
  return { begin, end };
}

/** --check: exit code 0 when the committed block equals `block`, else 1 naming the first line. */
function check(block: readonly string[]): number {
  const lines = readFileSync(REPORT_PATH, "utf8").split("\n");
  const { begin, end } = markers(lines);
  const committed = lines.slice(begin + 1, end);
  for (let i = 0; i < Math.max(committed.length, block.length); i++) {
    if (committed[i] !== block[i]) {
      const show = (s: string | undefined): string => (s === undefined ? "<end of block>" : `"${s}"`);
      process.stdout.write(`FAIL  --check line ${begin + 2 + i}: committed ${show(committed[i])} vs generated ${show(block[i])}\n`);
      return 1;
    }
  }
  process.stdout.write(`PASS  --check ${REPORT_PATH} block is current (${block.length} lines)\n`);
  return 0;
}

function write(block: readonly string[]): number {
  const lines = readFileSync(REPORT_PATH, "utf8").split("\n");
  const { begin, end } = markers(lines);
  writeFileSync(REPORT_PATH, [...lines.slice(0, begin + 1), ...block, ...lines.slice(end)].join("\n"));
  process.stdout.write(`wrote ${block.length} generated lines to ${REPORT_PATH}\n`);
  return 0;
}

async function run(mode: "print" | "--write" | "--check"): Promise<number> {
  const rc: RcResult = { lines: [], failed: false, verdicts: [] };
  let capture: CatalogueCapture;
  try {
    capture = loadCatalogueCapture(CAPTURE_PATH);
  } catch (err: unknown) {
    process.stdout.write(`FAIL  RC-1 capture parses and its control counts match — ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
  line(rc, true, `RC-1 capture parses and its control counts match: Q1 ${capture.batteries.length} rows = Q0a, Q2 ${capture.rates.length} rows = Q0b`, "");
  const chemistries = activeChemistries(capture);
  const grid = buildRequestGrid(chemistries.map((c) => c.chemistry));
  const m = await measure(capture, grid);
  const prov = engineProvenance();
  rcChecks(m, grid.length, prov, rc);
  process.stdout.write(`${rc.lines.join("\n")}\n`);
  if (rc.failed) return 1;
  const ctx: RunContext = { capture, chemistries, grid, outcomes: m.outcomes, density: m.density,
    engineSha: prov.sha, vacuous: prov.vacuous, referenceSha: REFERENCE_SHA, verdicts: rc.verdicts };
  const block = renderBlock(ctx);
  if (mode === "--write") return write(block);
  if (mode === "--check") return check(block);
  process.stdout.write(`${block.join("\n")}\n`);
  return 0;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = argv.slice(2);
  const mode = args.length === 0 ? "print" : args[0];
  if (args.length > 1 || (mode !== "print" && mode !== "--write" && mode !== "--check")) {
    process.stderr.write("usage: npx tsx scripts/audit/EBATT-527-recommendation-movement.ts [--write | --check]\n");
    return 2;
  }
  return run(mode);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv).then((code) => process.exit(code), (err: unknown) => {
    process.stderr.write(`EBATT-527 movement runner FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
