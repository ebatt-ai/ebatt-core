/**
 * EBATT-369 Sprint 3 (P09) — the green-board gate's shared shapes.
 *
 * Extracted from `verify-green-board.ts` in the Sprint-3 review pass: the gate
 * was one 598-line file against the 300-line cap in
 * `.claude/rules/quality-gates.md`. The cut follows the pure-judgement vs I/O
 * boundary SPEC §4.2 already draws:
 *
 *   green-board-types.ts   — these shapes and constants (no logic, no I/O)
 *   green-board-judge.ts   — the seven requirement evaluators + `judgeBoard()`
 *   verify-green-board.ts  — CLI parsing, rendering, `main()`, `--selftest`
 *
 * SPEC §4.2 declares `StepConclusion`, `RequirementId`, `RequirementResult` and
 * `BoardVerdict` under the `verify-green-board.ts` heading; they live here
 * instead so both halves of the split can import them without a cycle. Shapes
 * are unchanged. All of them are build-time-only (SPEC §6): never persisted,
 * never crossing an API boundary.
 */

import type { MatrixRow } from "./rebaseline-runtime-matrix";
import type { SkipBudgetEntry } from "./green-board-skip-budget";
import type { KnownRedEntry } from "./green-board-known-red";

/** Re-exported so the budget's shape has one import site, not two (SPEC §4.2). */
export type { SkipBudgetEntry, KnownRedEntry };

/**
 * A step conclusion as GitHub reports it in `…/actions/runs/{id}/jobs`.
 *
 * `number` is a Sprint-3 addition the plan records as a deviation from SPEC
 * §4.2: rendering only, because GitHub numbers post-job steps 74+, so an array
 * index would misname them.
 */
export interface StepConclusion {
  name: string;
  conclusion: "success" | "failure" | "skipped" | "cancelled" | null;
  /** GitHub's own step number. Rendering only; never load-bearing. */
  number?: number;
}

/**
 * One artifact as `gh api …/actions/runs/{id}/artifacts` reports it.
 *
 * Also a recorded deviation: SPEC §4.2's input carries no artifact field, yet
 * SPEC §5 test case 10 requires `R5-artifacts` to be able to FAIL.
 */
export interface ArtifactInfo {
  name: string;
  size_in_bytes: number;
  expired: boolean;
}

export type RequirementId =
  | "R1-skips"
  | "R2-canaries"
  | "R3-seed"
  | "R4-row20"
  | "R5-artifacts"
  | "R6-steps"
  | "R7-unexpected";

export interface RequirementResult {
  id: RequirementId;
  ok: boolean;
  /** Human-readable evidence, PASS or FAIL alike. Never empty. */
  detail: string;
}

export interface BoardVerdict {
  green: boolean;
  registry: { passed: number; failed: number; skipped: number; absent: number };
  suite: { expected: number; unexpected: number; skipped: number; flaky: number };
  redRows: readonly MatrixRow[];
  unbudgetedSkips: readonly { file: string; title: string }[];
  requirements: readonly RequirementResult[];
}

export interface JudgeInput {
  report: import("./rebaseline-runtime-matrix").PwReport;
  stats: BoardVerdict["suite"];
  steps: readonly StepConclusion[];
  budget: readonly SkipBudgetEntry[];
  /** EBATT-699: tracked failures. Required: an omitted budget must not read as "none known". */
  knownRed: readonly KnownRedEntry[];
  seedLog?: string;
  artifacts?: readonly ArtifactInfo[];
}

/** Bad usage, unreadable file or malformed JSON. Always MALFORMED_EXIT_CODE. */
export class GateInputError extends Error {}

export const MALFORMED_EXIT_CODE = 2;

export const PREFIX = "[green-board]";

/**
 * ANSI SGR codes. Playwright colours its expect() messages and GitHub colours
 * the command listing it echoes into `gh run view --log`, so both the rendered
 * red-row errors and R3's log scan must strip them first. Safe with the `g`
 * flag because every use is `.replace()`, not the stateful `.test()` the
 * classifier warns about (`rebaseline-runtime-matrix.ts:108-110`).
 */
export const ANSI_SGR_RE = /\u001B\[[0-9;]*m/g;
