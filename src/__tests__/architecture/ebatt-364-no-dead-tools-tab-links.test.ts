/**
 * EBATT-364 Sprint 2 — dead-route guard for `/tools?tab=…`.
 *
 * `/tools?tab=battery` and `/tools?tab=hydrogen` are DEAD routes: they return
 * 200 but render no calculator. `src/app/tools/page.tsx` takes no props, reads
 * no `searchParams`, and imports no calculator component — it is a static
 * link-card landing page. Sprint 1 retargeted all eight shipped `src/` links to
 * the two routes that actually render the calculators
 * (`/tools/ieee-485-battery-sizing`, `/tools/hydrogen-venting-calculator`).
 * This guard is the latch that keeps the dead literal out.
 *
 * SCOPE IS `src/` ONLY — and that is load-bearing, not tidiness (SPEC §2.5).
 * Two references under `e2e/` are DELIBERATE and must survive:
 *   - `e2e/fixtures/ebatt-354-probe-rows.ts:187` — the A2 cluster probe
 *     reproduces each owning test's journey verbatim; measuring the dead route
 *     is the entire point of row 19.
 *   - `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts:175` — same probe, needs
 *     the document the dead route returned.
 * A repo-wide scan would go permanently red against those and would put this
 * spec in direct conflict with EBATT-362. Do not widen the scope.
 *
 * The `__tests__` skip is load-bearing for TWO independent reasons:
 *   1. THIS file necessarily contains the dead literal — in `DEAD_ROUTE_PATTERN`
 *      and in the synthetic teeth fixtures below.
 *   2. The sibling EBATT-362 guard
 *      `src/__tests__/architecture/ebatt-331-runtime-route-target.test.ts`
 *      lives inside `src/` and holds the literal at `:41`
 *      (`const DEAD_ROUTE = "/tools?tab=";`). A `src/`-wide scan without the
 *      skip is red on its first run against a sibling guard that is itself
 *      correct. Both guards must exist; neither should be folded into the other.
 * Verified at authoring time: every `*.test.ts`/`*.test.tsx` under `src/` is
 * colocated inside a `__tests__` directory, so the skip excludes every test file
 * and no production file.
 *
 * This is a Node/vitest test, not a Workers surface, so `node:fs` is correct
 * here and `guard:worker` does not inspect it. Walk idiom follows the sibling
 * guard `no-new-project-workflows-writers.test.ts:30`.
 *
 * Known limitation (plan R7): a dead link assembled dynamically (string
 * concatenation) rather than written as a literal is out of reach of any regex
 * guard. Measured zero such sites at authoring time.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Root the walk relative to THIS file (robust under any vitest CWD):
//   <root>/src/__tests__/architecture/<thisFile>  →  ../../.. is <root>/src
const SRC_DIR = path.resolve(fileURLToPath(import.meta.url), "../../..");
const REPO_ROOT = path.resolve(SRC_DIR, "..");

/**
 * Any `/tools?tab=…` literal, however the query value is spelled.
 *
 * Deliberately NOT global: a `/g` regex carries `lastIndex` state across
 * `.test()` calls, which would make the teeth assertions order-dependent.
 */
export const DEAD_ROUTE_PATTERN = /\/tools\?tab=/;

/** Pure classifier — exported so the teeth test can prove the regex works. */
export function hasDeadToolsTabLink(source: string): boolean {
  return DEAD_ROUTE_PATTERN.test(source);
}

/**
 * Absolute paths of every `*.ts`/`*.tsx` file under `dir`.
 *
 * Skips `__tests__` (see the self-match note above) and `node_modules`. The
 * `entry.isFile()` guard keeps symlinks, sockets and FIFOs whose name ends
 * `.ts` away from `readFileSync`.
 */
function collectSourceFiles(dir: string, acc: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(abs, acc);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      acc.push(abs);
    }
  }
  return acc;
}

const toRepoRelative = (abs: string): string =>
  path.relative(REPO_ROOT, abs).split(path.sep).join("/");

describe("EBATT-364: the dead /tools?tab= route stays out of src/", () => {
  // Hoisted to module scope so the walk runs ONCE for all four cases, not four
  // times (plan F3 — the sibling guard does the same at :64).
  const scannedFiles = collectSourceFiles(SRC_DIR, []);

  it("no file under src/ references the dead /tools?tab= route", () => {
    const offenders = scannedFiles
      .filter((abs) => hasDeadToolsTabLink(readFileSync(abs, "utf8")))
      .map(toRepoRelative);

    expect(
      offenders,
      `these src/ files still reference the dead /tools?tab= route ` +
        `(use /tools/ieee-485-battery-sizing or /tools/hydrogen-venting-calculator ` +
        `— see EBATT-364 SPEC §4.1):\n  ${offenders.join("\n  ")}`,
    ).toEqual([]);
  });

  it("hasDeadToolsTabLink flags the dead route and clears the live routes (guard has teeth)", () => {
    // Synthetic fixtures — NOT real offenders on disk. Without these, a broken
    // regex would make the assertion above vacuously green.
    expect(hasDeadToolsTabLink('href="/tools?tab=battery"')).toBe(true);
    expect(hasDeadToolsTabLink('href="/tools?tab=hydrogen"')).toBe(true);
    expect(hasDeadToolsTabLink('encodeURIComponent("/tools?tab=battery")')).toBe(
      true,
    );
    expect(hasDeadToolsTabLink('href="/tools/ieee-485-battery-sizing"')).toBe(
      false,
    );
    expect(
      hasDeadToolsTabLink('href="/tools/hydrogen-venting-calculator"'),
    ).toBe(false);
    // Neighbouring live URLs that must not be swept up by the pattern.
    expect(hasDeadToolsTabLink('href="/tools"')).toBe(false);
    expect(hasDeadToolsTabLink('href="/tools?welcome=true"')).toBe(false);
  });

  it("the walk is non-vacuous — it reached src/ and collected real files", () => {
    // A loose floor, NOT an exact count: the population was 1158 at authoring
    // time and moves with every unrelated feature commit. An exact assertion
    // would turn this guard into a repo-wide tripwire.
    expect(scannedFiles.length).toBeGreaterThan(500);
    expect(scannedFiles.every((abs) => abs.startsWith(SRC_DIR + path.sep))).toBe(
      true,
    );
    // Sanity: a file we know exists under src/ and outside __tests__.
    expect(scannedFiles.map(toRepoRelative)).toContain("src/lib/calc-gate.ts");
  });

  it("e2e/ is out of the guard's reach — the deliberate probe references survive", () => {
    expect(path.basename(SRC_DIR)).toBe("src");

    const e2ePrefix = path.resolve(REPO_ROOT, "e2e") + path.sep;
    const e2eLeaks = scannedFiles
      .filter((abs) => abs.startsWith(e2ePrefix))
      .map(toRepoRelative);

    expect(
      e2eLeaks,
      `the guard must never scan e2e/ — these paths leaked in:\n  ${e2eLeaks.join("\n  ")}`,
    ).toEqual([]);
  });
});
