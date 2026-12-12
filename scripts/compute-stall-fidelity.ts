#!/usr/bin/env node
/**
 * compute-stall-fidelity.ts — EBATT-387 (P30) Sprint 1.
 *
 * Mechanises the transferability ratio `F` that EBATT-383 §2.5 made a Sprint-6
 * obligation, that every `*.stall-bucket.json` on record carries as `null`, and
 * that EBATT-387 §2.3a computed by hand. Joins a run's replica sidecar
 * (`*.stall-bucket.json`) to the same run's real-row sidecar(s)
 * (`*.attribution.json`) and prints F with every input's provenance.
 *
 * `AttributionSummary` (`e2e/fixtures/scene-attribution.ts:62-89`) carries NO
 * elapsed/window field, so the fourth number — `rowElapsedMs` — needs a third
 * input: the run's Playwright result `duration` (`--results`) or an explicit
 * `--row-elapsed-ms`. §2.3a discloses that this denominator brackets slightly
 * more than the recorder's own window, so F is an APPROXIMATION; mechanising it
 * removes the hand arithmetic, not the approximation. Hence the provenance line
 * per field, and the closing note.
 *
 * Usage:
 *   npm run stall:fidelity -- --row <4|6> --bucket <path.stall-bucket.json>
 *     (--attribution <path.attribution.json> | --diagnostics-dir <dir>)
 *     (--results <runtime-results.json> | --row-elapsed-ms <number>)
 *
 * Exit 0 = F computed · 2 = unusable input / bad usage. It REPORTS, it does not
 * gate: an F outside the band still exits 0 (contrast `verify-green-board.ts`,
 * whose 1 is a verdict). Nothing here re-derives or re-adjudicates any EBATT-383
 * §4.4 bucket, threshold or verdict (§7.2).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REGISTRY, type RegistryRow } from "./rebaseline-runtime-registry";
import { fileMatches, tagMatches } from "./rebaseline-runtime-matrix";

export interface FidelityInput {
  replicaBlockedMs: number;
  replicaElapsedMs: number;
  rowBlockedMs: number;
  rowElapsedMs: number;
}

/** EBATT-383 §2.5's PRE-COMMITTED band. Do not adjust (EBATT-387 §7.2). */
export const FIDELITY_BAND_MIN = 0.5;
export const FIDELITY_BAND_MAX = 2.0;

export function computeFidelityRatio(input: FidelityInput): number | null {
  const { replicaBlockedMs, replicaElapsedMs, rowBlockedMs, rowElapsedMs } = input;
  if (!Number.isFinite(replicaElapsedMs) || replicaElapsedMs <= 0) return null;
  if (!Number.isFinite(rowElapsedMs) || rowElapsedMs <= 0) return null;
  const rowRate = rowBlockedMs / (rowElapsedMs / 1000);
  if (!Number.isFinite(rowRate) || rowRate <= 0) return null;
  const replicaRate = replicaBlockedMs / (replicaElapsedMs / 1000);
  if (!Number.isFinite(replicaRate)) return null;
  return replicaRate / rowRate;
}

/** The band is INCLUSIVE at both edges (EBATT-387 §5 Sprint 1 case 5). */
export function isTransferable(f: number | null): boolean {
  return f !== null && f >= FIDELITY_BAND_MIN && f <= FIDELITY_BAND_MAX;
}

// --- I/O layer: reached only through the guarded main() at the tail. ---------

const USAGE = [
  "Usage: npm run stall:fidelity -- --row <4|6> --bucket <path.stall-bucket.json>",
  "         (--attribution <path.attribution.json> | --diagnostics-dir <dir>)",
  "         (--results <runtime-results.json> | --row-elapsed-ms <number>)",
  "Exit 0 = F computed · 2 = unusable input. Reports; never gates on the band.",
].join("\n");

function fail(message: string): never {
  console.error(`[stall-fidelity] ${message}`);
  process.exit(2);
}

function parseArgs(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    const hasValue = next !== undefined && !next.startsWith("--");
    out[argv[i].slice(2)] = hasValue ? next : "";
    if (hasValue) i++;
  }
  return out;
}

function readJson(file: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(file, "utf-8");
  } catch {
    return fail(`cannot read ${file}`);
  }
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return fail(`malformed JSON in ${file}`);
  }
}

function requireNumber(value: unknown, field: string, file: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fail(`field \`${field}\` missing or non-numeric in ${file}`);
  }
  return value;
}

function blockedMsOf(sidecar: Record<string, unknown>, file: string): number {
  const summary = (sidecar.summary ?? {}) as Record<string, unknown>;
  return requireNumber(summary.blockedMs, "summary.blockedMs", file);
}

/** Rule 3 — join attribution sidecars on the JSON body's `specFile` via
 *  `fileMatches`, never on the filename (a title slug, `stall-bucket.ts:260-263`)
 *  and never `===`. Aggregate, never first-match: one spec file can emit several
 *  sidecars in a run. */
function resolveRowBlockedMs(
  args: Record<string, string>,
  row: RegistryRow,
): { blockedMs: number; sources: string[] } {
  if (args.attribution) {
    return {
      blockedMs: blockedMsOf(readJson(args.attribution), args.attribution),
      sources: [args.attribution],
    };
  }
  const dir = args["diagnostics-dir"];
  if (!dir) return fail(`one of --attribution or --diagnostics-dir is required\n${USAGE}`);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return fail(`cannot list --diagnostics-dir ${dir}`);
  }
  const sources: string[] = [];
  let blockedMs = 0;
  for (const entry of entries.filter((e) => e.endsWith(".attribution.json")).sort()) {
    const file = path.join(dir, entry);
    const sidecar = readJson(file);
    if (typeof sidecar.specFile !== "string" || !fileMatches(sidecar.specFile, row.specFile)) continue;
    blockedMs += blockedMsOf(sidecar, file);
    sources.push(file);
  }
  if (sources.length === 0) {
    return fail(`no *.attribution.json in ${dir} has specFile matching ${row.specFile}`);
  }
  return { blockedMs, sources };
}

interface PwNode {
  title?: string;
  file?: string;
  tests?: { results?: { duration?: unknown }[] }[];
  specs?: PwNode[];
  suites?: PwNode[];
}

/** Rule 4 — walk `suites[]`/`specs[]` carrying the nearest ancestor `file` (the
 *  shape `flattenSpecs` walks, `rebaseline-runtime-matrix.ts:239-254`), keep every
 *  spec matching the row by (file, tag) PAIR, and SUM the durations. `duration` is
 *  absent from this repo's tolerant `PwResult`; when it is missing we exit 2 naming
 *  it rather than coercing `undefined` to 0. */
function sumRowDurations(
  nodes: PwNode[] | undefined,
  row: RegistryRow,
  inheritedFile: string,
  acc: { ms: number; specs: number; results: number },
  reportFile: string,
): void {
  for (const suite of nodes ?? []) {
    const suiteFile = suite.file ?? inheritedFile;
    for (const spec of suite.specs ?? []) {
      if (!fileMatches(spec.file ?? suiteFile, row.specFile)) continue;
      if (!tagMatches(spec.title ?? "", row.testTag)) continue;
      acc.specs++;
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          if (typeof result.duration !== "number" || !Number.isFinite(result.duration)) {
            fail(`results[].duration missing on "${spec.title}" in ${reportFile} — pass --row-elapsed-ms <number> instead`);
          }
          acc.ms += result.duration as number;
          acc.results++;
        }
      }
    }
    sumRowDurations(suite.suites, row, suiteFile, acc, reportFile);
  }
}

function resolveRowElapsedMs(
  args: Record<string, string>,
  row: RegistryRow,
): { elapsedMs: number; provenance: string } {
  const override = args["row-elapsed-ms"];
  if (override) {
    const parsed = Number(override);
    if (!Number.isFinite(parsed)) return fail(`--row-elapsed-ms ${override} is not a number`);
    if (args.results) console.error("[stall-fidelity] both --row-elapsed-ms and --results given; the explicit flag wins");
    return { elapsedMs: parsed, provenance: "--row-elapsed-ms (explicit override)" };
  }
  if (!args.results) return fail(`one of --results or --row-elapsed-ms is required\n${USAGE}`);
  const acc = { ms: 0, specs: 0, results: 0 };
  sumRowDurations((readJson(args.results).suites ?? []) as PwNode[], row, "", acc, args.results);
  if (acc.specs === 0) return fail(`no spec in ${args.results} matches ${row.specFile} ${row.testTag}`);
  return {
    elapsedMs: acc.ms,
    provenance: `${args.results} (sum of ${acc.results} results[].duration across ${acc.specs} spec(s))`,
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): void {
  const args = parseArgs(argv);
  if (argv.length === 0 || "help" in args || "h" in args) {
    console.error(USAGE);
    process.exit(2);
  }

  // Rule 1 — --row selects the REGISTRY entry; only rows 4 and 6 are in scope.
  const rowNo = Number(args.row);
  if (rowNo !== 4 && rowNo !== 6) return fail(`--row must be 4 or 6 (got ${JSON.stringify(args.row ?? "")})\n${USAGE}`);
  const row = REGISTRY.find((r) => r.failureNo === rowNo) as RegistryRow;

  // Rule 2 — the replica leg, from the stall-bucket sidecar's UNTRACED numbers.
  if (!args.bucket) return fail(`--bucket is required\n${USAGE}`);
  const bucket = readJson(args.bucket);
  if (bucket.row !== undefined && bucket.row !== rowNo) {
    return fail(`--row ${rowNo} disagrees with the sidecar's own row ${String(bucket.row)} in ${args.bucket}`);
  }
  const replicaBlockedMs = requireNumber(bucket.untracedBlockedMs, "untracedBlockedMs", args.bucket);
  const replicaElapsedMs = requireNumber(bucket.untracedElapsedMs, "untracedElapsedMs", args.bucket);

  const { blockedMs: rowBlockedMs, sources } = resolveRowBlockedMs(args, row);
  const { elapsedMs: rowElapsedMs, provenance } = resolveRowElapsedMs(args, row);
  const f = computeFidelityRatio({ replicaBlockedMs, replicaElapsedMs, rowBlockedMs, rowElapsedMs });

  // Rule 5 — one line per field, then F, the band verdict and the provenance.
  console.log(`row                 = ${rowNo}  (${row.specFile} ${row.testTag})`);
  console.log(`testTitle           = ${String(bucket.testTitle ?? "(absent)")}`);
  console.log(`replicaBlockedMs    = ${replicaBlockedMs}  <- untracedBlockedMs @ ${args.bucket}`);
  console.log(`replicaElapsedMs    = ${replicaElapsedMs}  <- untracedElapsedMs @ ${args.bucket}`);
  console.log(`rowBlockedMs        = ${rowBlockedMs}  <- summary.blockedMs summed over ${sources.length} sidecar(s): ${sources.join(", ")}`);
  console.log(`rowElapsedMs        = ${rowElapsedMs}  <- ${provenance}`);
  console.log(`F                   = ${f === null ? "null" : f.toFixed(6)}`);
  console.log(`band                = [${FIDELITY_BAND_MIN}, ${FIDELITY_BAND_MAX}] inclusive (EBATT-383 §2.5, pre-committed)`);
  console.log(`transferable        = ${isTransferable(f)}`);
  console.log("note                = rowElapsedMs and rowBlockedMs are not measured over byte-identical windows (EBATT-387 §2.3a); F is an approximation.");
  process.exit(0);
}

// Guarded so tests can import the pure core without triggering process.exit
// (same direct-invocation guard as the end of worker-constraint-guard.ts).
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
