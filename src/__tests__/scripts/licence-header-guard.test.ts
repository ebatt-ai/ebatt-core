/**
 * EBATT-917 — durable licence-banner guard.
 *
 * WHAT THIS CATCHES. The repository is published under the AGPL, yet 24
 * non-test source files under `src/` once opened with a false
 * "proprietary" licence banner above their `import "server-only";` line.
 * `server-only` is an architectural guard, not a licence claim. This test
 * fails if any non-test source file under `src/` ever carries that banner
 * token again, whether as a real comment or in a docblock.
 *
 * CASE-SENSITIVE ON PURPOSE. The marketing pages legitimately say "the
 * proprietary `ee/` layer" in lowercase, and the app tests assert that
 * copy. Only the uppercase banner token is banned, matching the
 * acceptance grep exactly.
 *
 * SPDX PROVENANCE. The ten hybrid engine files were ported from Julius
 * Susanto's CENTAUR / synthetic-solar work. Five derive from BSD 3-Clause
 * sources and carry the CENTAUR copyright notice; five trace to GPL-3.0
 * sources. Each must keep the exact SPDX line and attribution, and none
 * may claim a "clean-room" provenance it does not have. The clean-room ban
 * covers the whole engine directory, not only the ten listed files.
 *
 * STATIC SOURCE ONLY. No mocks, no subprocess, no import of any scanned
 * module (they are `server-only`). Only `readFileSync` / `readdirSync` /
 * `statSync`, rooted at the repository's working directory.
 *
 * THE ESCAPING RULE (do not "tidy" this). This file must not contain the
 * contiguous banner token anywhere — not in the needle, a comment, a test
 * title or a failure message — because the acceptance runs a recursive
 * grep over `src/`, `scripts/` and `.github/ra-legs/` and requires it to
 * print nothing. Build the needle at runtime, as below.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const ROOT = process.cwd();

/** Extensions treated as source: the tree's banners are `.ts`, the wider set covers the rest. */
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/** The banned banner token, assembled at runtime so this file never spells it. */
const BANNER_TOKEN = ["PROPRI", "ETARY"].join("");

/** The five CENTAUR-derived files: AGPL-3.0-or-later AND BSD-3-Clause. */
const BSD_FILES = [
  "src/lib/hybrid-calculator/engine/chron-sim.ts",
  "src/lib/hybrid-calculator/engine/sim-pv-batt.ts",
  "src/lib/hybrid-calculator/engine/sim-pv-batt-gen.ts",
  "src/lib/hybrid-calculator/engine/sim-mode4.ts",
  "src/lib/hybrid-calculator/engine/load-model.ts",
] as const;
/** The five GPL-3.0-derived files. */
const GPL_FILES = [
  "src/lib/hybrid-calculator/engine/kinetic-battery.ts",
  "src/lib/hybrid-calculator/engine/synth-solar.ts",
  "src/lib/hybrid-calculator/engine/markov-matrices.ts",
  "src/lib/hybrid-calculator/engine/hdkr.ts",
  "src/lib/hybrid-calculator/engine/solar-geometry.ts",
] as const;
/** The BSD notice the five CENTAUR-derived files must carry verbatim. */
const CENTAUR_NOTICE = "Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto";

/** Non-test source files under `src/`: skip `__tests__` directories and colocated test files. */
function isTestPath(rel: string): boolean {
  return rel.split("/").includes("__tests__") || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel);
}

/** Recursively collect source file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (SOURCE_EXTENSIONS.has(extname(full)) && !isTestPath(relPath)) {
      found.push(relPath);
    }
  }
  return found;
}

/** The raw text of a repo-relative file. */
function readSource(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** The first 20 lines of a repo-relative file. */
function firstTwentyLines(rel: string): string {
  return readSource(rel).split("\n").slice(0, 20).join("\n");
}

describe("EBATT-917 — no false licence banner in non-test source", () => {
  it("no non-test source file under src/ carries the banner token", () => {
    const files = walkSourceFiles("src");
    // Non-vacuity first: an absence check over a walk that scanned nothing proves nothing.
    expect(
      files.length,
      "the src/ walk found too few source files — this guard is scanning nothing",
    ).toBeGreaterThan(500);

    const offenders = files.filter((rel) => readSource(rel).includes(BANNER_TOKEN));
    expect(
      offenders,
      "non-test source files under src/ still carry the false licence banner token " +
        "(server-only is an architectural guard, not a provenance claim):\n" +
        offenders.join("\n"),
    ).toEqual([]);
  });
});

describe("EBATT-917 — hybrid engine SPDX and attribution headers", () => {
  it("the five CENTAUR/BSD files carry the combined SPDX line and the CENTAUR notice", () => {
    for (const rel of BSD_FILES) {
      const head = firstTwentyLines(rel);
      expect(head, `${rel}: missing AGPL-3.0-or-later AND BSD-3-Clause SPDX line`)
        .toContain("SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause");
      expect(head, `${rel}: missing the CENTAUR copyright notice`).toContain(CENTAUR_NOTICE);
    }
  });

  it("the GPL files carry the GPL-3.0-only SPDX line", () => {
    for (const rel of GPL_FILES) {
      expect(firstTwentyLines(rel), `${rel}: missing GPL-3.0-only SPDX line`)
        .toContain("SPDX-License-Identifier: GPL-3.0-only");
    }
  });

  it("no file under the hybrid engine directory claims a clean-room provenance", () => {
    const files = walkSourceFiles("src/lib/hybrid-calculator/engine");
    expect(files.length, "the engine-directory walk scanned nothing").toBeGreaterThan(0);
    for (const rel of files) {
      expect(readSource(rel), `${rel}: still claims a clean-room provenance`).not.toMatch(
        /clean-room/i,
      );
    }
  });
});
