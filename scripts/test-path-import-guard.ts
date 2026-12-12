#!/usr/bin/env node
/**
 * test-path-import-guard.ts
 *
 * Static guard that fails the build when a PRODUCTION module under `src/`
 * imports from a `__tests__/` path.
 *
 * Why this is worth a guard rather than a convention: the rule "nothing in a
 * `__tests__/` directory under `src/` reaches the Worker/client bundle" is used
 * routinely to decide whether a merged change needs a `wrangler deploy`. A single
 * counterexample in the tree silently falsifies that reasoning for every
 * change, not just its own.
 *
 * There was exactly one such counterexample. `src/app/room-layout-3d/
 * RoomLayout3DClient.tsx` imported its "Demo Fixtures" dropdown presets from
 * `src/lib/3d/__tests__/fixtures/`, so genuinely-production data shipped in the
 * client bundle from a path implying test-only. The fixtures were moved to
 * `src/lib/3d/fixtures/`; this guard keeps the rule true.
 *
 * Deliberately NOT folded into worker-constraint-guard.ts: that guard scans
 * only the *server* surface (app routes, middleware, `server-only` modules),
 * and the offender here was a *client* component, so a rule added there would
 * not have caught it.
 *
 * Scope: every non-test `.ts`/`.tsx` file under `src/`, client and server
 * alike, since both reach a bundle. Files inside `__tests__/` directories are
 * skipped — a test importing another test's helper is fine and expected.
 *
 * `scripts/` is out of scope on purpose: build/verify scripts never ship in a
 * bundle, so an import there carries none of the risk this guard exists for.
 *
 * Filesystem-only, so `npm run guard:test-imports` runs in CI in milliseconds.
 * Exits non-zero with file:line per hit so failures are actionable.
 *
 * Usage:
 *   npm run guard:test-imports
 *   npx tsx scripts/test-path-import-guard.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of the tree scanned. Only `src/` reaches the Worker/client bundle. */
export const GUARD_ROOT = "src" as const;

/**
 * Matches a module specifier containing a `__tests__` path segment, across
 * every form that pulls a module in: `from "..."`, bare `import "..."`,
 * dynamic `import("...")`, and `require("...")`. Both quote styles.
 *
 * The four sibling-relative `./fixtures/...` imports found during the original
 * sweep are a reminder that this catches the *destination* path, so a future
 * offender must literally name `__tests__` to slip past — which is the point.
 */
export const TEST_PATH_IMPORT =
  /(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"][^'"]*__tests__[^'"]*['"]/;

export interface TestPathImportHit {
  file: string;
  line: number;
  text: string;
}

/** True for comment-only lines, so prose naming `__tests__` (including this
 * guard's own docblock) does not false-positive. */
function isCommentLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

/** Collect `.ts`/`.tsx` files under `dir`, skipping `__tests__/` trees and
 * `node_modules/`. Anything returned is therefore a production module. */
function walk(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      results.push(...walk(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

/** Belt-and-braces: catches a stray `*.test.ts` colocated outside a
 * `__tests__/` directory, which `walk` would otherwise return. */
function isTestFile(relPath: string): boolean {
  return /\.(test|spec)\.tsx?$/.test(relPath);
}

/**
 * Scan production modules for imports from `__tests__/` paths. Reads source
 * only — never writes. Returns every hit as file:line so failures are
 * actionable.
 */
export function scanTestPathImports(
  rootDir: string = process.cwd(),
): TestPathImportHit[] {
  const hits: TestPathImportHit[] = [];
  for (const file of walk(path.resolve(rootDir, GUARD_ROOT))) {
    const rel = path.relative(rootDir, file);
    if (isTestFile(rel)) continue;

    let content: string;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }

    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (isCommentLine(lines[i])) continue;
      if (TEST_PATH_IMPORT.test(lines[i])) {
        hits.push({ file: rel, line: i + 1, text: lines[i].trim() });
      }
    }
  }
  return hits;
}

function main(): void {
  const hits = scanTestPathImports();

  if (hits.length === 0) {
    console.log(
      "PASS: no production module under src/ imports from a __tests__/ path.",
    );
    return;
  }

  console.error(
    `FAIL: ${hits.length} production module import(s) from a __tests__/ path.\n` +
      "Anything under src/**/__tests__/ is assumed NOT to reach the Worker/client\n" +
      "bundle — that assumption decides whether a merge needs a `wrangler deploy`.\n" +
      "If the imported module is real production data, move it to a normal\n" +
      "location (e.g. src/lib/<area>/fixtures/) and update its importers.\n",
  );
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line}`);
    console.error(`    ${hit.text}`);
  }
  process.exitCode = 1;
}

// Run only when invoked directly, so tests can import the scan function.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
