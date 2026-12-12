/**
 * EBATT-369 Sprint 3 (P09) — the green-board gate's `--selftest` FIXTURE DATA.
 * The cases that consume it are in `green-board-selftest-cases.ts`; the two were
 * one 429-line file until the Sprint-3 review pass enforced the 300-line cap in
 * `.claude/rules/quality-gates.md`.
 *
 * Pure: no `fs`, no network, no clock, no `console`, no top-level side effect
 * beyond building plain data (SPEC §7 — `--selftest` is the only acceptance the
 * builder can run in-dispatch, so it must never touch I/O).
 *
 * LOAD-BEARING fixture notes:
 *   - Each case gets its OWN inputs. A shared fixture would entangle
 *     requirements: e.g. skipping canary row 21 also produces an unbudgeted
 *     skip, which is CORRECT behaviour but would make case 5 stop being about
 *     R2. Cases 5 and 6 therefore pass a case-local budget with the row's own
 *     (file, tag) appended, so exactly one requirement can fail. The SHIPPED
 *     `SKIP_BUDGET` is never widened — case 11 pins it at 20.
 *   - Case 4's unbudgeted-skip fixture uses a file that is deliberately NOT in
 *     the registry. That is the regression which catches an R1 implemented over
 *     the registry instead of over the flat spec list — the single most likely
 *     way to ship a gate that passes vacuously.
 *   - Case 8/9's failing step name is the REAL string from
 *     `.github/workflows/e2e-runtime-acceptance.yml` (em-dash included), so the
 *     SPEC §2.3 finding is regression-covered byte-verbatim.
 *   - There are FOUR seed-log fixtures, and their provenance DIFFERS — each one's
 *     own docblock is authoritative. Two are MEASURED, content-verbatim from real
 *     `gh run view --log` payloads: SEED_LOG_CLEAN (run 30497429037, :14126) and
 *     SEED_LOG_WARNED_RENDERED (run 30281703146, :14217). Content-verbatim, not
 *     byte-verbatim: the payload text and the ANSI codes are copied as-is, but
 *     SEED_LOG_CLEAN's sub-second timestamp precision is truncated
 *     (`22:54:17.4Z` for the log's `22:54:17.4625663Z`). No R3 needle reads the
 *     timestamp — see RESEED_WARNING_RE / RESEED_ECHOED_SOURCE_RE in
 *     `green-board-judge.ts` — so the truncation costs no coverage.
 *     SEED_LOG_WARNED_RAW is
 *     RECONSTRUCTED — the raw `::warning::` form the same `|| echo` prints outside
 *     Actions, which GitHub never renders, kept so both branches of the
 *     `(?:::warning::|##\[warning\])` alternation stay covered.
 *     SEED_LOG_ECHO_AND_EMITTED_ON_ONE_LINE is DELIBERATELY SYNTHETIC and says so:
 *     no real log carries an echoed source and an emitted annotation on one line.
 *     Labelling this per fixture is load-bearing — the previous SEED_LOG_WARNED was
 *     an invented `::warning::` annotation in a shape no real log contains, passed
 *     off as measured, which is how 12/12 passed over a broken R3.
 */

import { REGISTRY, type RegistryRow } from "./rebaseline-runtime-registry";
import { SKIP_BUDGET, type SkipBudgetEntry } from "./green-board-skip-budget";
import { KNOWN_RED } from "./green-board-known-red";
import type { PwReport, PwSpec, PwSuite } from "./rebaseline-runtime-matrix";
import type {
  ArtifactInfo,
  BoardVerdict,
  JudgeInput,
  RequirementId,
  RequirementResult,
  StepConclusion,
} from "./green-board-types";

// Playwright-report builders (shapes mirror rebaseline-runtime-matrix.ts:372-375)

export const passed = (): PwSpec["tests"] => [{ status: "expected", results: [{ status: "passed" }] }];
export const failed = (msg: string): PwSpec["tests"] => [
  { status: "unexpected", results: [{ status: "failed", error: { message: msg } }] },
];
export const skipped = (): PwSpec["tests"] => [{ status: "skipped", results: [{ status: "skipped" }] }];
export const fileSuite = (file: string, ...specs: PwSpec[]): PwSuite => ({ title: file, file, specs, suites: [] });

/**
 * A report in which every one of the 26 registry rows is present and `passed`,
 * with per-`failureNo` overrides and optional extra suites. Generated FROM the
 * real registry so the fixture cannot drift away from it.
 */
export function board(
  overrides: Readonly<Record<number, PwSpec["tests"]>> = {},
  extra: readonly PwSuite[] = [],
): PwReport {
  return {
    suites: [
      ...REGISTRY.map((row) =>
        fileSuite(row.specFile, {
          title: `${row.testTag} registry row ${row.failureNo}`,
          file: row.specFile,
          tests: overrides[row.failureNo] ?? passed(),
        }),
      ),
      ...extra,
    ],
  };
}

function registryRow(no: number): RegistryRow {
  const row = REGISTRY.find((r) => r.failureNo === no);
  if (!row) throw new Error(`fixture bug: registry row ${no} does not exist`);
  return row;
}

/** Budget + this case's own row, so ONLY the requirement under test can fail. */
export function budgetPlus(no: number): readonly SkipBudgetEntry[] {
  const row = registryRow(no);
  return [
    ...SKIP_BUDGET,
    {
      specFile: row.specFile,
      testTag: row.testTag,
      guardVars: ["E2E_FIXTURE_ONLY"],
      reason: `Case-local fixture entry only — keeps this case about one requirement. NEVER shipped in SKIP_BUDGET.`,
    },
  ];
}

// Step, artifact and seed-log fixtures

/** Verbatim from .github/workflows/e2e-runtime-acceptance.yml (em-dash included). */
export const POSTURE_STEP = "§8.A preview Origin posture (browser-free, deterministic — EBATT-366)";
export const AUTHZ_STEP = "§8.A expert-authz Origin discriminator (EBATT-355)";
export const GATE_STEP = "§8.A runtime gate (browser-free, deterministic)";

/**
 * Verbatim from `.github/workflows/e2e-runtime-browser.yml`, NOT the acceptance
 * workflow: EBATT-395 moved this step there, along with the "Upload
 * runtime-results JSON (EBATT-347 re-baseline capture)" string used inline by
 * STEPS_ALL_OK / STEPS_POSTURE_FAILED below. The three constants ABOVE stayed in
 * `e2e-runtime-acceptance.yml`.
 */
export const LATE_CONDITIONAL_STEP = "Print captured FPS baseline (EBATT-308 capture dispatch only)";

const ok = (name: string, number: number): StepConclusion => ({ name, conclusion: "success", number });

export const STEPS_ALL_OK: readonly StepConclusion[] = [
  ok("Set up job", 1),
  ok(POSTURE_STEP, 12),
  ok(AUTHZ_STEP, 13),
  ok(GATE_STEP, 14),
  ok("Upload runtime-results JSON (EBATT-347 re-baseline capture)", 33),
  { name: LATE_CONDITIONAL_STEP, conclusion: "skipped", number: 36 },
];

/** Run 30497429037's shape: step 12 red, 13/14 voided, 15+ still ran, 36 skipped for its own reason. */
export const STEPS_POSTURE_FAILED: readonly StepConclusion[] = [
  ok("Set up job", 1),
  { name: POSTURE_STEP, conclusion: "failure", number: 12 },
  { name: AUTHZ_STEP, conclusion: "skipped", number: 13 },
  { name: GATE_STEP, conclusion: "skipped", number: 14 },
  ok("Upload runtime-results JSON (EBATT-347 re-baseline capture)", 33),
  { name: LATE_CONDITIONAL_STEP, conclusion: "skipped", number: 36 },
];

/** A `cancelled` step: it did not fail, but it did not pass either (review M2). */
export const STEPS_GATE_CANCELLED: readonly StepConclusion[] = [
  ok("Set up job", 1),
  ok(POSTURE_STEP, 12),
  ok(AUTHZ_STEP, 13),
  { name: GATE_STEP, conclusion: "cancelled", number: 14 },
];

/** An unrecognised conclusion — what `parseSteps` maps to `null` (review M2). */
export const STEPS_GATE_NO_CONCLUSION: readonly StepConclusion[] = [
  ok("Set up job", 1),
  ok(POSTURE_STEP, 12),
  ok(AUTHZ_STEP, 13),
  { name: GATE_STEP, conclusion: null, number: 14 },
];

export const ARTIFACTS_OK: readonly ArtifactInfo[] = [
  { name: "e2e-runtime-artifacts", size_in_bytes: 2913690, expired: false },
  { name: "runtime-diagnostics", size_in_bytes: 6112, expired: false },
  { name: "runtime-results", size_in_bytes: 19572, expired: false },
];
export const ARTIFACTS_ZERO_DIAGNOSTICS: readonly ArtifactInfo[] = ARTIFACTS_OK.map((a) =>
  a.name === "runtime-diagnostics" ? { ...a, size_in_bytes: 0 } : a,
);
export const ARTIFACTS_NO_DIAGNOSTICS: readonly ArtifactInfo[] = ARTIFACTS_OK.filter(
  (a) => a.name !== "runtime-diagnostics",
);

/**
 * A CLEAN log — and deliberately not a trivial one. Line 2 is verbatim (modulo
 * the ANSI codes, which R3 strips) from run 30497429037's `gh run view --log` at
 * :14126: GitHub echoes the workflow's own `|| echo "::warning::…"` SOURCE into
 * the Run group, so the needle is PRESENT in the log of a run whose re-seed
 * succeeded. SPEC §4.2's sketched regex false-FAILS on exactly this line, which
 * would make a GREEN verdict unreachable. This fixture is that regression.
 */
export const SEED_LOG_CLEAN =
  "ebatt-269-runtime\tPlaywright browser spec\t2026-07-29T22:54:17.4Z \u001B[36;1mtsx scripts/seed-expert-reply-e2e.ts \\\u001B[0m\n" +
  'ebatt-269-runtime\tPlaywright browser spec\t2026-07-29T22:54:17.4Z \u001B[36;1m  || echo "::warning::re-seed seed-expert-reply-e2e.ts failed (non-fatal, EBATT-357 §27)"\u001B[0m\n' +
  "ebatt-269-runtime\tPlaywright browser spec\t2026-07-29T22:54:19.0Z [seed] done. Fixture identifiers:\n";

/**
 * The clean log plus the annotation GitHub ACTUALLY EMITS. Byte-verbatim from
 * run 30281703146 — the run whose expert-reply re-seed really did fail — line
 * 14217 of `gh run view 30281703146 -R ebatt-ai/ebatt --log`:
 *
 *   ##[warning]re-seed seed-expert-reply-e2e.ts failed (non-fatal, EBATT-357 §27)
 *
 * This replaces an invented `::warning::`-prefixed line that the previous
 * revision of this file labelled "a genuinely EMITTED annotation". It was not:
 * GitHub parses `::warning::` off the step's stdout and RENDERS it as
 * `##[warning]`, so no `gh run view --log` payload ever contains the emitted
 * `::warning::` form. Validating R3's needle against that invented shape is why
 * 12/12 selftest cases passed over an R3 that could not fail on a real log.
 */
export const SEED_LOG_WARNED_RENDERED =
  SEED_LOG_CLEAN +
  "ebatt-269-runtime\tUNKNOWN STEP\t2026-07-27T15:55:33.4678676Z ##[warning]re-seed seed-expert-reply-e2e.ts failed (non-fatal, EBATT-357 §27)\n";

/**
 * The same failure in the RAW workflow-command form. Retained deliberately even
 * though GitHub never renders it: this is what the identical `|| echo` prints
 * when the seed script is run outside Actions, and covering both forms is what
 * keeps the `(?:::warning::|##\[warning\])` alternation honest in both branches.
 * Note it is a payload, NOT preceded by `echo "` — that is what distinguishes it
 * from SEED_LOG_CLEAN's line 2.
 */
export const SEED_LOG_WARNED_RAW =
  SEED_LOG_CLEAN +
  "ebatt-269-runtime\tPlaywright browser spec\t2026-07-29T22:54:20.0Z ::warning::re-seed seed-expert-reply-e2e.ts failed (non-fatal, EBATT-357 §27)\n";

/**
 * DELIBERATELY SYNTHETIC — the one log fixture here that is NOT measured, and
 * labelled so, because an unlabelled invented fixture is what let a broken R3
 * pass 12/12. `gh run view --log` emits one timestamped payload per line, so no
 * real log carries the echoed `|| echo "::warning::…"` SOURCE and a genuinely
 * emitted annotation on the SAME line. It exists to pin the review's L2 note:
 * the echo discriminator is applied as a STRIP before the needle test, not as a
 * line-wide veto, so such a line still FAILs. A veto would return PASS here.
 */
export const SEED_LOG_ECHO_AND_EMITTED_ON_ONE_LINE =
  'ebatt-269-runtime run  || echo "::warning::re-seed seed-expert-reply-e2e.ts failed (non-fatal)" ' +
  "##[warning]re-seed seed-expert-reply-e2e.ts failed (non-fatal)\n";

export const ALL_GREEN: JudgeInput = {
  report: board(),
  stats: { expected: REGISTRY.length, unexpected: 0, skipped: 0, flaky: 0 },
  steps: STEPS_ALL_OK,
  budget: SKIP_BUDGET,
  knownRed: KNOWN_RED,
  seedLog: SEED_LOG_CLEAN,
  artifacts: ARTIFACTS_OK,
};

export const from = (over: Partial<JudgeInput>): JudgeInput => ({ ...ALL_GREEN, ...over });

export const ALL_IDS: readonly RequirementId[] = [
  "R1-skips",
  "R2-canaries",
  "R3-seed",
  "R4-row20",
  "R5-artifacts",
  "R6-steps",
  "R7-unexpected",
];

// Assertion helpers

export type Fail = (message: string) => void;

export function requirement(
  fail: Fail,
  v: BoardVerdict,
  id: RequirementId,
  wantOk: boolean,
): RequirementResult {
  const r = v.requirements.find((x) => x.id === id) ?? { id, ok: false, detail: "" };
  if (r.ok !== wantOk) fail(`${id} ok=${r.ok}, expected ${wantOk} — detail: ${r.detail || "(missing)"}`);
  // SPEC §4.2: evidence on BOTH branches. A PASS with no detail is not auditable.
  if (r.detail.trim() === "") fail(`${id} has an empty detail`);
  return r;
}

export const isGreen = (fail: Fail, v: BoardVerdict, want: boolean): void => {
  if (v.green !== want) fail(`green=${v.green}, expected ${want}`);
};

export const mentions = (fail: Fail, haystack: string, needle: string, what: string): void => {
  if (!haystack.includes(needle)) fail(`${what} does not mention ${JSON.stringify(needle)} — got: ${haystack}`);
};

export const redRowNos = (v: BoardVerdict): number[] => v.redRows.map((r) => r.failureNo);
