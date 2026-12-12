/**
 * EBATT-367 drift guard: row 17's H₂ fills must WAIT for the `ssr:false` chunk.
 *
 * `e2e/ebatt-329-h2-parity.runtime.spec.ts` `[§8.A #3]` guarded each of its five
 * `#h2-*` fills behind an immediate `isVisible()` predicate. Unlike `fill()`,
 * `waitFor()` and `expect().toBeVisible()`, that predicate does NOT auto-wait, and
 * the calculator is `dynamic(..., { ssr: false, loading: () => null })`
 * (`src/components/tools/HydrogenVentingCalculator.tsx:14-20`), so at ~270ms no
 * input was mounted yet. All five fills were silently skipped, no `onChange`
 * fired, `hasUserInteracted` never flipped
 * (`src/hooks/useH2VentingCalculatorState.ts:181-182`), no
 * `POST /api/v1/calculate/h2-venting` was ever issued, `apiResult` stayed null and
 * the `{apiResult && ...}` block owning `h2-save-chip`
 * (`CosmicHydrogenVentingCalculator.tsx:499,592`) never rendered — surfacing 60s
 * later as a confusing `element(s) not found` on a DOWNSTREAM affordance. That is
 * registry row 17 (`docs/test-plans/EBATT-347-runtime-acceptance-rebaseline.md:131`),
 * measured in CI run `30374006543` (EBATT-367 §2.2).
 *
 * This guard turns that root cause into a standing assertion so a silently-skipped
 * fill cannot return to either owned file.
 *
 * Static-source only: `readFileSync` + regex, no network, no D1, no Playwright —
 * the same convention as the sibling guards in this directory.
 *
 * SCOPE — TWO EXPLICIT FILES, never a glob over `e2e/**`. Two other files carry
 * the guarded-fill idiom LEGITIMATELY, and a broadened scan would go permanently
 * red on correct code:
 *   - `e2e/ieee485-323-h2-bridge.runtime.spec.ts:186` — guards a room-params form
 *     that is genuinely conditional ("may appear when no project room dims are
 *     present"), so skipping it when absent is the intended behaviour.
 *   - `e2e/admin-atlas/promotion-full-journey.e2e.ts:212` — an optional
 *     confirmation dialog that may not render at all.
 * The scan must also never reach `src/`, because THIS FILE necessarily contains
 * the banned idiom inside `SILENT_SKIP` below — the same self-reference trap
 * documented in `ebatt-364-no-dead-tools-tab-links.test.ts:22-33`.
 * Naming files explicitly also fails loudly on a rename, which is the correct
 * behaviour for a drift guard.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = process.cwd();

/** The owning runtime test and the A2 probe that mirrors it verbatim. */
const OWNED = [
  "e2e/ebatt-329-h2-parity.runtime.spec.ts",
  "e2e/fixtures/ebatt-354-probe-rows.ts",
];

/** The non-waiting predicate that silently swallowed all five row-17 fills. */
const SILENT_SKIP = /isVisible\(\)\s*\.catch\(\(\)\s*=>\s*false\)/;

/** The auto-waiting form that replaced it (EBATT-367 §4.1/§4.2). */
const AWAITS_VISIBILITY = /waitFor\(\{\s*state:\s*"visible"/;

/**
 * Strip block comments before asserting — in BOTH directions.
 *
 * Negative: both headers name the defect in order to EXPLAIN it, so asserting
 * over raw source would fail on an honest comment (EBATT-361 correction C1,
 * avoided the same way as the `ebatt-331` sibling guard).
 *
 * Positive: a guard that a block comment alone can satisfy is not a guard. The
 * probe header legitimately mentions `waitFor({ state: "visible" })` in prose at
 * `ebatt-354-probe-rows.ts:175`; only the real call at `:202` should count.
 *
 * COUPLING: this is why those headers must stay BLOCK comments. Reformatting them
 * to `//` lines turns the negative assertion red on a truthful comment. Stripping
 * `//` to end-of-line is deliberately NOT done — it would corrupt any `https://`
 * literal.
 */
function executableSourceOf(path: string): string {
  return readFileSync(join(REPO_ROOT, path), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
}

describe("EBATT-367: row 17's fills wait for the ssr:false chunk to hydrate", () => {
  for (const path of OWNED) {
    const executable = executableSourceOf(path);

    it(`${path} does not silently skip a fill`, () => {
      expect(
        SILENT_SKIP.test(executable),
        `${path} must not guard a fill on the non-waiting isVisible(); use ` +
          `waitFor({ state: "visible" }) — EBATT-367 §2.5`,
      ).toBe(false);
    });

    it(`${path} waits for visibility before filling`, () => {
      expect(
        AWAITS_VISIBILITY.test(executable),
        `${path} must wait for the dynamically imported field to appear ` +
          `(in executable code, not only in a comment) — EBATT-367 §2.5`,
      ).toBe(true);
    });
  }
});
