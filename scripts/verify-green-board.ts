/**
 * EBATT-369 Sprint 3 (P09) — the green-board gate's entrypoint: input parsing,
 * rendering, `main()` and the `--selftest` driver. The judgement itself is in
 * `green-board-judge.ts` (pure) and the shared shapes in `green-board-types.ts`;
 * this is the ONLY module in the set that reads a file or exits a process.
 *
 * One offline command that answers "is the runtime-acceptance board green?"
 * without anyone hand-classifying anything: a Playwright `runtime-results.json`,
 * a `gh api …/runs/{id}/jobs` payload, that run's artifact list and its log in;
 * a verdict whose exit code mirrors it out.
 *
 * Why per-step conclusions: a suppressor decouples a job's conclusion from what
 * its steps actually did — at run 30497429037 the JOB concluded `failure` while
 * the RUN concluded `success`, so reading the badge or the run conclusion is
 * worthless where the step conclusions are not (SPEC §2.1). EBATT-395 moved the
 * two surviving suppressors (`continue-on-error: true`, and the `|| true` on the
 * Playwright command) out of `e2e-runtime-acceptance.yml` and into
 * `e2e-runtime-browser.yml`. So job `ebatt-269-runtime` is now suppressor-free
 * and ITS job conclusion IS trustworthy; the two suppressors — and therefore
 * this per-step-conclusion requirement — now apply to `ebatt-269-browser`.
 *
 * Usage:
 *   npm run verify:green-board -- [path/to/runtime-results.json] \
 *     [--steps <jobs.json>] [--seed-log <run.log>] [--artifacts <artifacts.json>]
 *   npx tsx scripts/verify-green-board.ts --selftest
 *
 * Exit codes — 0 GREEN · 1 NOT GREEN · 2 malformed input / unreadable file /
 * bad usage (with a `[green-board]` stderr line). Exit 2 DELIBERATELY diverges
 * from `rebaseline-runtime-matrix.ts:617`, which exits 1 on malformed input:
 * this script gates, so "I could not judge" must be distinguishable from
 * "I judged it red".
 *
 * OPERATOR NOTE, so a correct verdict is not read as a bug: R3-seed and
 * R5-artifacts report `unproven` (ok:false) when `--seed-log` / `--artifacts`
 * are not supplied, and R6-steps does the same without `--steps`. An unproven
 * requirement is not a passed one, so **the gate cannot report GREEN unless all
 * four inputs are supplied.** That is intended — the alternative is a gate that
 * passes by being asked less.
 *
 * These are Node scripts run by tsx (fs/process available); NOT Worker code, so
 * `npm run guard:worker` (which scans `src/` only) is unaffected.
 */

import { readFileSync } from "node:fs";
import { REGISTRY } from "./rebaseline-runtime-registry";
import { fileMatches, flattenSpecs, tagMatches, type FlatSpec, type MatrixRow, type PwReport } from "./rebaseline-runtime-matrix";
import { SKIP_BUDGET } from "./green-board-skip-budget";
import { KNOWN_RED } from "./green-board-known-red";
import { judgeBoard, truncate } from "./green-board-judge";
import {
  ANSI_SGR_RE,
  GateInputError,
  MALFORMED_EXIT_CODE,
  PREFIX,
  type ArtifactInfo,
  type BoardVerdict,
  type StepConclusion,
} from "./green-board-types";
import { SELFTEST_CASES } from "./green-board-selftest-cases";

// render() — the SPEC §3 Journey A output. PASS/FAIL line format follows
// verify-expert-reply-runtime.ts:73-76 (two spaces, em-dash), except that the
// evidence prints for PASS too: Sprint 4 pastes this output verbatim into the
// verdict document, and a bare "PASS" is not auditable.
const MAX_ERROR_CHARS = 140;

/** The red row's first non-blank error line, re-joined with the same matchers. */
function errorLine(flat: readonly FlatSpec[], row: MatrixRow): string {
  const hit = flat.find((s) => fileMatches(s.file, row.specFile) && tagMatches(s.title, row.testTag));
  const first = (hit?.errorText ?? "")
    .replace(ANSI_SGR_RE, "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!first) return "(no error text — the row is absent from this report)";
  return truncate(first, MAX_ERROR_CHARS);
}

/** Cluster a red row by its owning directory — derived, never a hard-coded row list. */
const cluster = (specFile: string): string => specFile.slice(0, specFile.lastIndexOf("/") + 1) || "e2e/";

export function render(v: BoardVerdict, flat: readonly FlatSpec[]): string {
  const out: string[] = [`${PREFIX} EBATT-369 (P09) runtime-acceptance board verdict`, "", "Requirements:"];
  for (const r of v.requirements) out.push(`${r.ok ? "PASS" : "FAIL"}  ${r.id} — ${r.detail}`);

  out.push(
    "",
    `Registry (${REGISTRY.length} rows): ${v.registry.passed} passed, ${v.registry.failed} failed, ` +
      `${v.registry.skipped} skipped, ${v.registry.absent} absent`,
    `Suite stats: ${v.suite.expected} expected, ${v.suite.unexpected} unexpected, ` +
      `${v.suite.skipped} skipped, ${v.suite.flaky} flaky`,
    "",
    `Red rows (${v.redRows.length}):`,
  );
  if (v.redRows.length === 0) out.push("  (none)");
  for (const row of v.redRows) {
    out.push(
      `  #${row.failureNo}  ${row.currentStatus}  ${row.signature}  ` +
        `${row.specFile} ${row.testTag}  [cluster ${cluster(row.specFile)}]`,
      `      ${errorLine(flat, row)}`,
    );
  }

  out.push("", `Unbudgeted skips (${v.unbudgetedSkips.length}):`);
  if (v.unbudgetedSkips.length === 0) out.push("  (none — every suite skip is declared in the budget)");
  for (const s of v.unbudgetedSkips) out.push(`  ${s.file} ${s.title}`);

  const reasons = v.requirements.filter((r) => !r.ok).length + (v.redRows.length > 0 ? 1 : 0);
  out.push("", v.green ? "VERDICT: GREEN" : `VERDICT: NOT GREEN — ${reasons} reason(s)`);
  return out.join("\n");
}

// Input parsing — every branch throws GateInputError, so main() has exactly one
// exit-2 site and --selftest exercises the branches with no I/O at all.

export interface CliArgs {
  resultsPath: string;
  stepsPath?: string;
  seedLogPath?: string;
  artifactsPath?: string;
}

const DEFAULT_RESULTS_PATH = "e2e-results/runtime-results.json";
const USAGE =
  "usage: tsx scripts/verify-green-board.ts [results.json] " +
  "[--steps <jobs.json>] [--seed-log <run.log>] [--artifacts <artifacts.json>] | --selftest";

export function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { resultsPath: DEFAULT_RESULTS_PATH };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--selftest") continue;
    if (a === "--steps" || a === "--seed-log" || a === "--artifacts") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new GateInputError(`${a} needs a file path`);
      }
      if (a === "--steps") args.stepsPath = value;
      else if (a === "--seed-log") args.seedLogPath = value;
      else args.artifactsPath = value;
      i += 1;
      continue;
    }
    if (a.startsWith("--")) throw new GateInputError(`unknown flag ${a}`);
    positional.push(a);
  }
  if (positional.length > 1) {
    throw new GateInputError(`expected at most one results path, got ${positional.length}`);
  }
  if (positional[0]) args.resultsPath = positional[0];
  return args;
}

function parseJson(raw: string, what: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new GateInputError(`cannot parse ${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * `stats` sits at the artifact's TOP LEVEL, not on `PwReport` — and a missing
 * one is malformed, never zeros: rendering `expected: 0` as though measured is
 * a false-green surface.
 */
export function parseResults(raw: string): { report: PwReport; stats: BoardVerdict["suite"] } {
  const parsed = parseJson(raw, "results JSON");
  const stats = (parsed as { stats?: Record<string, unknown> } | null)?.stats;
  if (!stats || typeof stats !== "object") {
    throw new GateInputError("results JSON has no top-level `stats` — refusing to report a tally that was not measured");
  }
  const num = (k: keyof BoardVerdict["suite"]): number => {
    const value = stats[k];
    if (typeof value !== "number") throw new GateInputError(`results JSON stats.${k} is not a number`);
    return value;
  };
  return {
    report: parsed as PwReport,
    stats: { expected: num("expected"), unexpected: num("unexpected"), skipped: num("skipped"), flaky: num("flaky") },
  };
}

/** Flatten `jobs[].steps[]` in array order — the order carries R6's consequence semantics. */
export function parseSteps(raw: string): StepConclusion[] {
  const parsed = parseJson(raw, "jobs JSON") as { jobs?: unknown };
  if (!Array.isArray(parsed?.jobs)) {
    throw new GateInputError("jobs JSON has no `jobs` array (expected `gh api …/actions/runs/<id>/jobs` output)");
  }
  const out: StepConclusion[] = [];
  for (const job of parsed.jobs as Array<{ steps?: unknown }>) {
    const steps = Array.isArray(job?.steps) ? (job.steps as Array<Record<string, unknown>>) : [];
    for (const s of steps) {
      const c = s.conclusion;
      out.push({
        name: typeof s.name === "string" ? s.name : "(unnamed step)",
        conclusion:
          c === "success" || c === "failure" || c === "skipped" || c === "cancelled" ? c : null,
        number: typeof s.number === "number" ? s.number : undefined,
      });
    }
  }
  return out;
}

export function parseArtifacts(raw: string): ArtifactInfo[] {
  const parsed = parseJson(raw, "artifacts JSON");
  const list = Array.isArray(parsed) ? parsed : (parsed as { artifacts?: unknown } | null)?.artifacts;
  if (!Array.isArray(list)) {
    throw new GateInputError("artifacts JSON has no `artifacts` array (expected `gh api …/actions/runs/<id>/artifacts` output)");
  }
  return (list as Array<Record<string, unknown>>).map((a) => ({
    name: typeof a?.name === "string" ? a.name : "",
    size_in_bytes: typeof a?.size_in_bytes === "number" ? a.size_in_bytes : 0,
    expired: a?.expired === true,
  }));
}

// --selftest — the SPEC §5 Sprint-3 cases plus one review-driven regression. The
// driver is here; fixture data in ./green-board-selftest-fixtures and the cases
// in ./green-board-selftest-cases, both pure (no fs/network/clock) so SPEC §7
// holds. The gate is INJECTED as `GateApi`, so there is no runtime import cycle.

export interface GateApi {
  judgeBoard: typeof judgeBoard;
  parseArgs: typeof parseArgs;
  parseResults: typeof parseResults;
  parseSteps: typeof parseSteps;
  parseArtifacts: typeof parseArtifacts;
  GateInputError: typeof GateInputError;
  MALFORMED_EXIT_CODE: number;
}

function selftest(): number {
  const api: GateApi = {
    judgeBoard,
    parseArgs,
    parseResults,
    parseSteps,
    parseArtifacts,
    GateInputError,
    MALFORMED_EXIT_CODE,
  };
  const failures: string[] = [];
  for (const c of SELFTEST_CASES) {
    c.run(api, (message) => failures.push(`case ${c.n} (${c.name}): ${message}`));
  }
  if (failures.length > 0) {
    console.error("SELFTEST FAIL:");
    for (const f of failures) console.error("  - " + f);
    return 1;
  }
  // Count derived from the case list so the literal and the list cannot drift.
  const spec = SELFTEST_CASES.filter((c) => c.n <= 12).length;
  console.log(
    `SELFTEST PASS: ${SELFTEST_CASES.length}/${SELFTEST_CASES.length} green-board cases ` +
      `(SPEC §5 Sprint-3 1-${spec} + ${SELFTEST_CASES.length - spec} review-driven regression).`,
  );
  return 0;
}

// main() — read → judge → render → exit. The exit code and the rendered VERDICT
// line are computed from the same `verdict.green`.

function readText(path: string, what: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    throw new GateInputError(`cannot read ${what} at '${path}': ${err instanceof Error ? err.message : String(err)}`);
  }
}

function main(): void {
  if (process.argv.includes("--selftest")) process.exit(selftest());

  let verdict: BoardVerdict;
  let flat: readonly FlatSpec[];
  try {
    const args = parseArgs(process.argv.slice(2));
    const { report, stats } = parseResults(readText(args.resultsPath, "results JSON"));
    const steps = args.stepsPath ? parseSteps(readText(args.stepsPath, "jobs JSON")) : [];
    const seedLog = args.seedLogPath ? readText(args.seedLogPath, "seed log") : undefined;
    const artifacts = args.artifactsPath ? parseArtifacts(readText(args.artifactsPath, "artifacts JSON")) : undefined;
    flat = flattenSpecs(report.suites);
    verdict = judgeBoard({ report, stats, steps, budget: SKIP_BUDGET, knownRed: KNOWN_RED, seedLog, artifacts });
  } catch (err) {
    if (err instanceof GateInputError) {
      console.error(`${PREFIX} ${err.message}`);
      console.error(`${PREFIX} ${USAGE}`);
      process.exit(MALFORMED_EXIT_CODE);
    }
    throw err;
  }

  console.log(render(verdict, flat));
  process.exit(verdict.green ? 0 : 1);
}

// Run only when invoked directly (tsx), NOT when imported for a unit test.
// Mirrors scripts/rebaseline-runtime-matrix.ts:636-638. Still matches ONLY this
// entrypoint after the split: no sibling file name ends `verify-green-board.ts`.
if (process.argv[1] && /verify-green-board(\.ts)?$/.test(process.argv[1])) {
  main();
}
