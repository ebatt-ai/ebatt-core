/**
 * EBATT-699 Sprint 1 — the green-board gate's KNOWN-RED budget and the
 * suite-wide `R7-unexpected` requirement.
 *
 * PURE, like `green-board-judge.ts`: no `fs`, no network, no clock, no
 * `process`, no `console`, no top-level side effect. The skip budget and the
 * known-red budget are deliberately separate: a skip is never a failure and a
 * failure is never skip-budgeted (SPEC §2.1). The type-only import cycle
 * `green-board-types ⇄ green-board-known-red` has the same shape as the
 * shipped `types ⇄ skip-budget` one.
 */

import { REGISTRY } from "./rebaseline-runtime-registry";
import { fileMatches, tagMatches, type FlatSpec, type MatrixRow } from "./rebaseline-runtime-matrix";
import type { BoardVerdict, RequirementResult } from "./green-board-types";

/**
 * One declared, TRACKED failure. Same join as `SkipBudgetEntry`: `specFile` +
 * `testTag`, plain leading-token match, never a RegExp.
 */
export interface KnownRedEntry {
  /** Repo-relative `e2e/…` spec-file path. */
  specFile: string;
  /** The leading `[…]` tag on the owning `test(...)` title, byte-verbatim. */
  testTag: string;
  /** Open GitHub issues that track the failure. Never empty. */
  issues: readonly number[];
  /** What fails, where it was measured, and what closing it takes. */
  reason: string;
}

/**
 * Empty since EBATT-769. Its one entry, `[S4-A-R3]` on registry row 1 (#654/#698), became a
 * runner-capability skip in SKIP_BUDGET, and a pair is never in both budgets
 * (green-board-known-red.test.ts case 2). Pinned empty by that file's case 1: a new entry is a
 * deliberate edit naming an open issue.
 */
export const KNOWN_RED: readonly KnownRedEntry[] = [];

const declares = (
  knownRed: readonly KnownRedEntry[],
  file: string,
  title: string,
): KnownRedEntry | undefined =>
  knownRed.find((k) => fileMatches(file, k.specFile) && tagMatches(title, k.testTag));

const onRegistry = (s: FlatSpec): boolean =>
  REGISTRY.some((r) => fileMatches(s.file, r.specFile) && tagMatches(s.title, r.testTag));

/**
 * `file [tag]` — the FULL leading bracketed tag, closing `]` included.
 *
 * Binding operator amendment 3: SPEC §5's `title.split(" ")[0]` renders
 * `[§8.A A1]` as `[§8.A`, which names the wrong test. Fall back to the first
 * token only when a title does not start with `[` (no such title exists in the
 * registry or the suite today; a failure must never be dropped from the detail).
 */
const named = (s: FlatSpec): string => {
  const close = s.title.startsWith("[") ? s.title.indexOf("]") : -1;
  const tag = close >= 0 ? s.title.slice(0, close + 1) : s.title.split(" ")[0];
  return `${s.file} ${tag}`;
};

/**
 * Registry red rows minus a FAILED row the known-red budget declares. An ABSENT
 * row stays red: a known-red test that did not run at all is not "known red", it
 * is a row that proves nothing (the R2/R4 rule).
 */
export function unbudgetedRedRows(
  matrix: readonly MatrixRow[],
  knownRed: readonly KnownRedEntry[],
): MatrixRow[] {
  return matrix.filter(
    (r) =>
      r.currentStatus === "absent" ||
      (r.currentStatus === "failed" && declares(knownRed, r.specFile, r.testTag) === undefined),
  );
}

/**
 * R7 — no unexpected result anywhere in the suite outside the known-red budget.
 * Computed over the FLAT spec list (as R1 is), never the registry. A failed
 * REGISTRY row is left to the red-row path, so one cause is one FAIL line.
 * SKIP_BUDGET is never consulted: a failure cannot be skip-budgeted.
 */
export function r7Unexpected(
  flat: readonly FlatSpec[],
  stats: BoardVerdict["suite"],
  knownRed: readonly KnownRedEntry[],
): RequirementResult {
  const failed = flat.filter((s) => s.status === "failed");
  const known = failed.filter((s) => declares(knownRed, s.file, s.title) !== undefined);
  const offBudget = failed.filter((s) => !known.includes(s) && !onRegistry(s));
  const problems: string[] = [];
  if (stats.unexpected > failed.length) {
    problems.push(
      `stats.unexpected is ${stats.unexpected} but the report attributes only ${failed.length} failed ` +
        "test(s); an unattributed failure is never assumed to be budgeted",
    );
  }
  if (offBudget.length > 0) {
    problems.push(
      `${offBudget.length} unexpected result(s) outside the ${knownRed.length}-entry known-red budget — ` +
        offBudget.map(named).join("; "),
    );
  }
  const knownText =
    known.length === 0
      ? "no known-red failure this run"
      : "known-red: " +
        known
          .map((s) => `${named(s)} (#${declares(knownRed, s.file, s.title)?.issues.join("/#")})`)
          .join("; ");
  const healed = knownRed.filter((k) => !known.some((s) => declares([k], s.file, s.title) !== undefined));
  const healedText =
    healed.length === 0
      ? ""
      : `; known-red entr${healed.length === 1 ? "y" : "ies"} that did NOT fail this run (remove once fixed): ` +
        healed.map((k) => `${k.specFile} ${k.testTag}`).join("; ");
  return problems.length > 0
    ? { id: "R7-unexpected", ok: false, detail: `${problems.join(". ")}. ${knownText}` }
    : {
        id: "R7-unexpected",
        ok: true,
        detail: `no unexpected result outside the known-red budget (${failed.length} failed); ${knownText}${healedText}`,
      };
}
