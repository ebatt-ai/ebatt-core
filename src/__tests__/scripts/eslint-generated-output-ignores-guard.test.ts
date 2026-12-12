/**
 * EBATT-460 (P02) — generated-output ESLint ignore guard.
 *
 * WHAT THIS CATCHES. `eslint.config.mjs` ignored `.open-next/**` but not
 * `.wrangler/**`. ESLint 9's directory expansion (what `eslint .` does to turn
 * `.` into a file list) uses a default extension set that includes `.mjs`
 * INDEPENDENTLY of the config's `files` patterns — so a `bundledWorker-*.mjs`
 * under `.wrangler/tmp/` was enumerated and parsed into an AST even though no
 * config block carries rules for `.mjs`. All of the cost, none of the signal: a
 * lint run following `npm run preview:local` exhausted heap and left a 4.5 GB
 * core dump on a 4-core worker (#870). The failure is order-dependent — lint
 * BEFORE a preview build is fine — which is why it read as intermittent and got
 * blamed on whatever diff was under test. Case 1 is that exact defect and fails
 * against the pre-fix config.
 *
 * SIX ENTRIES, NOT FIVE. `GENERATED_OUTPUT_DIRS` carries `e2e-results` as well
 * as the four siblings named in the spec title, per SPEC §4.3's dated deferral
 * resolution: its producer is the Playwright config
 * (`playwright.preview.config.ts` `reporter` → `e2e-results/runtime-results.json`),
 * not an npm script, which is why an earlier scripts-only search missed it.
 *
 * ROOT-ANCHORED ON PURPOSE — DO NOT "NORMALISE". Every pattern this guard
 * pins is bare (`coverage/**`), never globstar-prefixed. A flat-config
 * `ignores` entry of `out/**` matches only the top-level directory:
 * `src/lib/out/x.ts` stays LINTED. That property is the entire reason these
 * additions are safe, and prefixing them with a globstar segment would
 * silently start ignoring source directories that merely share a name. Case 5
 * is the fence against that, and it derives its probes from the registry so a
 * seventh entry is covered the day it is added. Case 4 does NOT fence it — its
 * paths are nested under no generated-output name, so the rewrite moves none of
 * them; that gap was measured, not assumed (review
 * `docs/reviews/EBATT-460-review-20260902T004740Z.md`). (The offending prefix is
 * spelled out in case 5's line comment below — it cannot be written in this
 * block comment, because the sequence would terminate the comment.)
 *
 * EXISTENCE-AGNOSTIC BY CONSTRUCTION. `isPathIgnored()` resolves purely from
 * path patterns and does not require the file to exist, and `git ls-files`
 * likewise reports on the index rather than the disk. This matters: in a fresh
 * worktree most of these directories are absent, so a guard that stat()'d the
 * filesystem would pass vacuously there and mean nothing.
 *
 * CONTENT, NEVER LINE NUMBER. Assertions match on behaviour and content, per
 * this guard family's established convention
 * (`ieee485-datasheet-inertness-guard.test.ts`).
 *
 * STATIC/TOOLING ONLY. No `vi.mock`, no engine invocation, no component
 * import — only the ESLint programmatic API and `git ls-files`.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { ESLint } from "eslint";

const ROOT = process.cwd();

const eslint = new ESLint({ cwd: ROOT });
// EBATT-571 (#1289): ESLint loads eslint.config.mjs, and the plugin graph it
// imports, on an instance's first isPathIgnored() call and caches it on that
// instance. Awaiting that load here moves it into collection; it used to run
// inside case 1's 5 s budget. calculateConfigForFile() is the call
// isPathIgnored() makes; the result is not needed.
await eslint.calculateConfigForFile("eslint.config.mjs");

/**
 * Directories the config must exclude: gitignored generated output holding zero
 * tracked files (SPEC §2.5's twofold discriminator). `generated/` deliberately
 * does NOT appear here — it is neither gitignored nor untracked. Naming is not
 * evidence; tracking is.
 */
const GENERATED_OUTPUT_DIRS: readonly string[] = [
  ".wrangler",
  "coverage",
  "test-results",
  "playwright-report",
  "graphify-out",
  "e2e-results",
];

/** Paths that MUST remain linted — tracked source, including the deceptively-named `generated/`. */
const MUST_STAY_LINTED: readonly string[] = [
  "generated/types.ts",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  "src/lib/calculations/server/engine-ieee485.ts",
  "scripts/preview-local.mjs",
];

/** Files tracked in git under `dir`, per the index (independent of what is on disk). */
const trackedUnder = (dir: string): string[] =>
  execFileSync("git", ["ls-files", "--", dir], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);

describe("eslint generated-output ignores (#870)", () => {
  // Case 1 — the reported defect. FAILS against the pre-fix config.
  it("ignores generated Worker bundles under .wrangler/tmp", async () => {
    expect(
      await eslint.isPathIgnored(
        ".wrangler/tmp/pages-x/bundledWorker-0.1234.mjs",
      ),
    ).toBe(true);
  });

  // Case 2 — every registry entry is excluded at a nested path.
  it.each(GENERATED_OUTPUT_DIRS)("ignores %s/", async (dir) => {
    expect(await eslint.isPathIgnored(`${dir}/nested/artifact.js`)).toBe(true);
  });

  // Case 3 — acceptance criterion 3 as a standing invariant rather than a
  // one-time diff: an ignored directory must never come to hide tracked source.
  // If a contributor ever commits a file into one of these, this goes red and
  // names both the directory and the file, forcing a deliberate choice.
  it.each(GENERATED_OUTPUT_DIRS)("%s/ holds no tracked file", (dir) => {
    expect(trackedUnder(dir)).toEqual([]);
  });

  // Case 4 — the lint surface did not shrink where it matters. Specifically
  // prevents a future "tidy-up" from adding `generated/**` on the strength of
  // its name. It says nothing about how the entries above are anchored: none of
  // these paths sits under a directory sharing a name with a registry entry, so
  // a globstar rewrite would leave all four green. Case 5 covers that.
  it.each(MUST_STAY_LINTED)("still lints %s", async (file) => {
    expect(await eslint.isPathIgnored(file)).toBe(false);
  });

  // Case 5 — the entries stay ROOT-ANCHORED. `coverage/**` ignores only the
  // top-level directory, so a source directory that merely shares the name
  // stays linted; rewriting the entries as `**/coverage/**` would silently
  // unlint it. Measured: that rewrite leaves cases 1-4 green while
  // `src/coverage/x.ts` and its siblings become IGNORED — exactly what SPEC
  // §2.1 forbids. Derived from the registry, so it extends with it. Probe paths
  // need not exist (see EXISTENCE-AGNOSTIC above).
  it.each(GENERATED_OUTPUT_DIRS)("still lints src/%s/", async (dir) => {
    expect(await eslint.isPathIgnored(`src/${dir}/x.ts`)).toBe(false);
  });
});
