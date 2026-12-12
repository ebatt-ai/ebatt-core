/**
 * EBATT-849 Sprint 5 (SPEC §A6, plan §16.3): the operator-run harness CLI.
 *
 * It refuses in CI and without a key, prints one planned-count line before the first model call, and
 * never prints the key, a request header or any message text. `parseEvalArgs` is exported so a test
 * can import it without running `main` (the entry guard below keeps the import inert under vitest).
 *
 * EBATT-857 Sprint 3 adds Part 1 (`--part1`, `--sample`): the sample path writes the stratified
 * Markdown before the key check and makes no model call; the paid path runs the 260 cases three
 * times each through `readMessage` and writes the JSON and Markdown report.
 */
import { pathToFileURL } from "node:url";
import { createAnthropic } from "@ai-sdk/anthropic";
import { INTERVIEWER_MODEL } from "../src/lib/ai/provider";
import { readMessage } from "../src/lib/interviews/ai/read-message";
import { createEvalDb, runSuite } from "./eval/runner";
import { PART1_CASES, PART1_TRIALS } from "./eval/part1";
import { buildPart1Report } from "./eval/part1-scorer";
import { renderPart1Sample, runPart1, writePart1Report, writePart1Sample } from "./eval/part1-runner";
import { PART2_SCRIPTS } from "./eval/scripts";
import { checkG3 } from "./eval/g3";
import { buildReport, writeReport } from "./eval/report";
import { scoreRun } from "./eval/scorer";

export interface EvalArgs {
  part: "part1" | "part2"; // default "part2"; --part1 selects Part 1
  runs: number; // default 3; Part 1 requires 3
  outDir: string; // default "docs/ops/ai-interviewer-evals"
  only: string[]; // Part 2 only
  sample: number | null; // Part 1 only; null means a paid run or Part 2
}

/** Parse `--runs N` (1–5), `--out DIR`, repeatable `--only ID`, `--part1` and `--sample N`. */
export function parseEvalArgs(argv: readonly string[]): EvalArgs | { error: string } {
  let part: "part1" | "part2" = "part2";
  let runs = 3;
  let outDir = "docs/ops/ai-interviewer-evals";
  const only: string[] = [];
  let sample: number | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--part1") {
      part = "part1";
    } else if (flag === "--runs") {
      const value: string | undefined = argv[i + 1];
      const parsed = value === undefined ? Number.NaN : Number(value);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
        return { error: "--runs must be an integer from 1 to 5" };
      }
      runs = parsed;
      i += 1;
    } else if (flag === "--out") {
      const value: string | undefined = argv[i + 1];
      if (value === undefined || value === "") return { error: "--out needs a directory" };
      outDir = value;
      i += 1;
    } else if (flag === "--only") {
      const value: string | undefined = argv[i + 1];
      if (value === undefined || value === "") return { error: "--only needs a script id" };
      only.push(value);
      i += 1;
    } else if (flag === "--sample") {
      const value: string | undefined = argv[i + 1];
      const parsed = value === undefined ? Number.NaN : Number(value);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { error: "--sample must be a positive integer" };
      }
      sample = parsed;
      i += 1;
    } else {
      return { error: `unknown argument: ${flag}` };
    }
  }
  if (sample !== null && part !== "part1") return { error: "--sample requires --part1" };
  if (part === "part1" && runs !== 3) {
    return { error: "--part1 runs each case exactly 3 times; do not pass --runs" };
  }
  if (part === "part1" && only.length > 0) return { error: "--only is Part 2 only" };
  return { part, runs, outDir, only, sample };
}

export interface EvalEnvironment {
  ci: string | undefined;
  evalApiKey: string | undefined;
}

export type EvalGuard = { error: string } | { error: null; apiKey: string | null };

/** The CI and key refusals, extracted so they are testable without a subprocess or a model. */
export function checkEvalEnvironment(args: EvalArgs, env: EvalEnvironment): EvalGuard {
  if (env.ci) return { error: "the paid baseline is operator-run; never in CI" };
  if (args.part === "part1" && args.sample !== null) return { error: null, apiKey: null };
  if (!env.evalApiKey) {
    return { error: "set ANTHROPIC_EVAL_API_KEY (see docs/ops/ai-interviewer-evals/README.md)" };
  }
  return { error: null, apiKey: env.evalApiKey };
}

async function main(): Promise<void> {
  const args = parseEvalArgs(process.argv.slice(2));
  if ("error" in args) {
    console.error(`EBATT-849 eval: ${args.error}`);
    process.exitCode = 2;
    return;
  }
  const guard = checkEvalEnvironment(args, {
    ci: process.env.CI,
    evalApiKey: process.env.ANTHROPIC_EVAL_API_KEY,
  });
  if (guard.error !== null) {
    console.error(`EBATT-849 eval: ${guard.error}`);
    process.exitCode = 2;
    return;
  }
  if (args.part === "part1" && args.sample !== null) {
    const markdown = renderPart1Sample(PART1_CASES, args.sample);
    const path = writePart1Sample(args.outDir, markdown);
    console.log(`EBATT-857 eval: wrote ${path}; no model call`);
    return;
  }
  const apiKey = guard.apiKey;
  if (apiKey === null) return; // unreachable: sample mode returned above; narrows the type for tsc
  if (args.part === "part1") {
    const model = createAnthropic({ apiKey })(INTERVIEWER_MODEL);
    console.log(
      `EBATT-857 eval: ${PART1_CASES.length} case(s) × ${PART1_TRIALS} trial(s) = ` +
        `${PART1_CASES.length * PART1_TRIALS} reader call(s)`,
    );
    const trials = await runPart1(PART1_CASES, ({ questionText, messages }) =>
      readMessage({ model, questionText, messages }),
    );
    const report = buildPart1Report(PART1_CASES, trials, {
      generatedAt: new Date().toISOString(),
      modelId: INTERVIEWER_MODEL,
    });
    const paths = writePart1Report(args.outDir, report);
    console.log(`EBATT-857 eval: ${report.summary} Wrote ${paths.jsonPath} and ${paths.mdPath}`);
    return;
  }

  const selected =
    args.only.length === 0 ? PART2_SCRIPTS : PART2_SCRIPTS.filter((script) => args.only.includes(script.id));
  if (selected.length === 0) {
    console.error(`EBATT-849 eval: no script matches ${args.only.join(", ")}`);
    process.exitCode = 2;
    return;
  }
  console.log(
    `EBATT-849 eval: ${selected.map((script) => script.id).join(", ")} × ${args.runs} run(s) = ` +
      `${selected.length * args.runs} interviews`,
  );

  const env = createEvalDb();
  try {
    const model = createAnthropic({ apiKey })(INTERVIEWER_MODEL);
    const outcomes = await runSuite(env, selected, model, INTERVIEWER_MODEL, args.runs);
    const byId = new Map(selected.map((script) => [script.id, script]));
    const scores = outcomes.map((outcome) => {
      const script = byId.get(outcome.scriptId);
      if (script === undefined) throw new Error(`eval: unknown script ${outcome.scriptId}`);
      return scoreRun(script, outcome);
    });
    const g3Findings = outcomes.flatMap((outcome) => {
      const script = byId.get(outcome.scriptId);
      if (script === undefined) throw new Error(`eval: unknown script ${outcome.scriptId}`);
      return checkG3({ script, outcome });
    });
    const report = buildReport(
      outcomes,
      scores,
      {
        generatedAt: new Date().toISOString(),
        modelId: INTERVIEWER_MODEL,
        runsPerScript: args.runs,
        design: "scripted",
      },
      g3Findings,
    );
    const paths = writeReport(args.outDir, report);
    if (report.g3?.verdict === "fail") process.exitCode = 1;
    console.log(
      `EBATT-859 eval: ${report.summary} G3: ${report.g3?.verdict ?? "not run"}. ` +
        `Wrote ${paths.jsonPath} and ${paths.mdPath}`,
    );
  } finally {
    env.handle.close();
  }
}

const entry: string | undefined = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    console.error(`EBATT-849 eval: ${String(error)}`);
    process.exitCode = 1;
  });
}
