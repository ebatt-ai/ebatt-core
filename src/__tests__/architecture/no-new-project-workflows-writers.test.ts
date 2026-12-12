/**
 * EBATT-332 Sprint 4 (FINAL) — writer-allowlist guard.
 *
 * Freezes the legacy `project_workflows` table against NEW code. The
 * canonical project key is `project_contexts.id` (migration 0068); the only
 * code still permitted to `INSERT`/`UPDATE` `project_workflows` is the live
 * legacy AI-workflow engine under `src/lib/project-workflow/`. Full removal of
 * those writers is deferred to P19 (Legacy retirement, SPEC §9); this guard is
 * the teeth behind SPEC §1.3 Deviation 3 — "no NEW writers".
 *
 * How it works: recursively scan `src/` for `*.ts`/`*.tsx` files whose content
 * matches a whitespace-tolerant write pattern, then assert every match lives
 * under the allowlisted `src/lib/project-workflow/` prefix.
 *
 * Self-match note (SPEC §5 / plan R-1): THIS file necessarily contains the
 * write-pattern literals (in the regex and the synthetic fixtures) and lives
 * OUTSIDE the allowlist dir, so a naive scan would flag the guard against
 * itself. The walk therefore excludes any `__tests__` directory — test files
 * are not production writers, and no other test file contains the write
 * pattern (verified against HEAD). This is a Node/vitest test (not a Workers
 * surface), so `guard:worker` does not inspect it and `node:fs` is correct.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Root the walk relative to THIS file (robust under any vitest CWD — plan F2):
//   <root>/src/__tests__/architecture/<thisFile>  →  ../../.. is <root>/src
const SRC_DIR = path.resolve(fileURLToPath(import.meta.url), "../../..");
const REPO_ROOT = path.resolve(SRC_DIR, "..");

/** Whitespace-tolerant `INSERT INTO` / `UPDATE` write to `project_workflows`. */
const WRITE_PATTERN = /(INSERT\s+INTO|UPDATE)\s+project_workflows\b/i;

/** The sole legacy-engine module allowed to write `project_workflows`. */
const ALLOWED_PREFIX = "src/lib/project-workflow/";

/** Pure classifier — a repo-relative path is a disallowed writer iff it is not
 *  inside the allowlisted legacy-engine module. Exported for the teeth test. */
export function isDisallowedWriter(relPath: string): boolean {
  return !relPath.startsWith(ALLOWED_PREFIX);
}

/** Collect repo-relative (`/`-separated) paths of `*.ts`/`*.tsx` files under
 *  `dir` whose content writes `project_workflows`. Skips `__tests__` (dodges
 *  the self-match) and `node_modules`. */
function collectWriterFiles(dir: string, acc: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectWriterFiles(abs, acc);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      if (WRITE_PATTERN.test(readFileSync(abs, "utf8"))) {
        acc.push(path.relative(REPO_ROOT, abs).split(path.sep).join("/"));
      }
    }
  }
  return acc;
}

describe("EBATT-332: project_workflows is frozen against new writers", () => {
  const writerFiles = collectWriterFiles(SRC_DIR, []);

  it("scan is non-empty (canary — the walker actually reaches src/ and finds real writers)", () => {
    // A mis-rooted or broken walk would return [] and vacuously pass the
    // allowlist assertion below; this canary makes that failure loud.
    expect(writerFiles.length).toBeGreaterThan(0);
  });

  it("detects the known legacy-engine writers (walker sanity)", () => {
    expect(writerFiles).toContain("src/lib/project-workflow/queries.ts");
    expect(writerFiles).toContain("src/lib/project-workflow/state-queries.ts");
  });

  it("every project_workflows writer lives under the allowlisted legacy-engine module", () => {
    const offenders = writerFiles.filter(isDisallowedWriter);
    expect(offenders).toEqual([]);
  });

  it("isDisallowedWriter flags an out-of-allowlist path and clears the legacy module (guard has teeth)", () => {
    // Synthetic fixtures — NOT real offenders in the repo. Proves a hypothetical
    // new writer added outside src/lib/project-workflow/ would be caught,
    // without adding a real offender (SPEC §5: "temporary fixture string … not
    // by writing a real offender").
    expect(isDisallowedWriter("src/app/api/v1/packages/download/route.ts")).toBe(true);
    expect(isDisallowedWriter("src/lib/design-package/package-queries.ts")).toBe(true);
    expect(isDisallowedWriter("src/lib/project-workflow/queries.ts")).toBe(false);
    expect(isDisallowedWriter("src/lib/project-workflow/state-queries.ts")).toBe(false);
  });
});
