/**
 * EBATT-769 — the SKIP_BUDGET entry shapes, moved out of `green-board-skip-budget.ts` so
 * that data module stays under the 300-line cap as it grows. Pure types: no runtime code.
 * `green-board-skip-budget.ts` re-exports both names, so no importer changes.
 */

/**
 * EBATT-BUGFIX-2358 — an owner-gated SOURCE CONSTANT, not an env var. The test
 * skips while the exported constant equals `skipsWhile`; the owner flips it in
 * source, not in CI.
 */
export interface SkipGuardConstant {
  /** Repo-relative path of the module that exports the constant. */
  module: string;
  /** The exported `const` name, byte-verbatim. */
  name: string;
  /**
   * The constant's value while the skip is correct. The entry must exist iff
   * the constant has this value.
   */
  skipsWhile: boolean;
}

/**
 * One declared, expected skip. `specFile` + `testTag` join exactly as the
 * registry does — plain leading-token match, never a RegExp.
 */
export interface SkipBudgetEntry {
  /** Repo-relative `e2e/…` spec-file path. */
  specFile: string;
  /** The leading `[…]` tag on the owning `test(...)` title, byte-verbatim. */
  testTag: string;
  /**
   * Env var names whose absence makes this skip correct. Never a value. Empty
   * ONLY on an owner-gated entry, which sets `guardConstant` instead.
   */
  guardVars: readonly string[];
  /**
   * EBATT-BUGFIX-2358: set ONLY on an owner-gated source-constant entry (with
   * `guardVars: []`). Absent on every env-gated entry. Such an entry is checked
   * by its own iff test, never by the env-var invariant.
   */
  guardConstant?: SkipGuardConstant;
  /** Why the skip is expected: the guard site, and what closing it would take. */
  reason: string;
}
