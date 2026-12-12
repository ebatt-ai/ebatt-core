#!/usr/bin/env node
/**
 * opennext-patch-guard.ts
 *
 * Fails the build when `opennextjs-cloudflare build` produced a bundle whose
 * middleware-manifest code-patch did NOT apply. Shipping that bundle takes the
 * whole site down: every route 500s at runtime with
 *   Error: Dynamic require of "/.next/server/middleware-manifest.json" is not supported
 * because the unpatched getter reaches for a Node `require` that Workers has no
 * implementation for.
 *
 * This has happened at least three times in production (EBATT-315 Sprint 3,
 * EBATT-316 Sprint 1, EBATT-336), each time caught only by a rollback AFTER the
 * site was already down, or by a deployer remembering to grep the bundle by hand.
 *
 * Root cause is environmental, not source-level: with a donor/symlinked
 * `node_modules`, opennext's ast-grep code-patch step silently no-ops (~500ms
 * instead of the healthy ~5s) and emits an UNPATCHED getter. Clearing `.next` /
 * `.open-next` does NOT fix it — only a fresh `npm ci` does. That is why no
 * source-level check can catch this and the emitted bundle must be inspected.
 *
 * The check codifies exactly what the pipeline deployers have been doing by hand
 * every sprint (see docs/architecture-status/EBATT-318-Sprint3.md, -319-Sprint2,
 * -322-Sprint1, -330-Sprint2, -334-Sprint1, all recording the same two greps):
 *
 *   healthy  -> >=1 patched `getMiddlewareManifest(){return null}`
 *            -> 0 surviving `require(this.middlewareManifestPath)`
 *
 * Deliberately fails when the bundle is ABSENT rather than passing vacuously —
 * a guard that goes green because it found nothing to check is worse than no
 * guard, since it reads as proof.
 *
 * Usage:
 *   npx opennextjs-cloudflare build && npm run guard:opennext-patch
 *   npx tsx scripts/opennext-patch-guard.ts [path/to/handler.mjs]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** The deployable Worker bundle emitted by `opennextjs-cloudflare build`. */
export const HANDLER_REL =
  ".open-next/server-functions/default/handler.mjs" as const;

/**
 * The patched form the code-patch step must produce. Whitespace-tolerant: the
 * exact spacing is a bundler detail we should not depend on, but the shape
 * (nullary getter returning null) is the actual contract.
 */
export const PATCHED = /getMiddlewareManifest\s*\(\s*\)\s*\{\s*return\s+null\s*[;}]/g;

/**
 * The unpatched survivor. This is the one that actually kills the site — a
 * Node `require` of the manifest path, which Workers cannot resolve.
 */
export const UNPATCHED = /require\s*\(\s*this\.middlewareManifestPath\s*\)/g;

export interface PatchVerdict {
  ok: boolean;
  patched: number;
  unpatched: number;
  bytes: number;
  reason?: string;
}

function count(haystack: string, re: RegExp): number {
  // Fresh lastIndex per call — these are module-level /g regexes.
  re.lastIndex = 0;
  let n = 0;
  while (re.exec(haystack) !== null) n++;
  re.lastIndex = 0;
  return n;
}

/**
 * Inspect an emitted handler bundle. Pure: takes source text, returns a verdict.
 * Separated from file IO so it is testable without a 16MB fixture.
 */
export function judgeBundle(source: string): PatchVerdict {
  const patched = count(source, PATCHED);
  const unpatched = count(source, UNPATCHED);
  const bytes = source.length;

  if (unpatched > 0) {
    return {
      ok: false,
      patched,
      unpatched,
      bytes,
      reason: `${unpatched} unpatched require(this.middlewareManifestPath) survivor(s) — this bundle 500s site-wide on Workers`,
    };
  }
  if (patched === 0) {
    return {
      ok: false,
      patched,
      unpatched,
      bytes,
      reason:
        "no patched getMiddlewareManifest() found — the code-patch step did not apply",
    };
  }
  return { ok: true, patched, unpatched, bytes };
}

/** Read + judge the built bundle. Throws if it is missing (never passes vacuously). */
export function checkBuiltBundle(
  handlerPath: string = path.resolve(process.cwd(), HANDLER_REL),
): PatchVerdict {
  if (!fs.existsSync(handlerPath)) {
    throw new Error(
      `bundle not found at ${handlerPath}\n` +
        "Run `npx opennextjs-cloudflare build` first. This guard inspects the " +
        "EMITTED bundle — there is no source-level equivalent, because the " +
        "failure is environmental (donor node_modules), not in the source.",
    );
  }
  return judgeBundle(fs.readFileSync(handlerPath, "utf8"));
}

function main(): void {
  const arg = process.argv[2];
  const handlerPath = arg
    ? path.resolve(process.cwd(), arg)
    : path.resolve(process.cwd(), HANDLER_REL);

  let v: PatchVerdict;
  try {
    v = checkBuiltBundle(handlerPath);
  } catch (err) {
    console.error(`FAIL: ${(err as Error).message}`);
    process.exitCode = 1;
    return;
  }

  const where = path.relative(process.cwd(), handlerPath);
  const mb = (v.bytes / 1024 / 1024).toFixed(1);

  if (v.ok) {
    console.log(
      `PASS: opennext middleware-manifest patch applied — ${v.patched} patched getter(s), ` +
        `0 unpatched survivors (${where}, ${mb}MB).`,
    );
    return;
  }

  console.error(
    `FAIL: ${v.reason}\n` +
      `  bundle:    ${where} (${mb}MB)\n` +
      `  patched:   ${v.patched}\n` +
      `  unpatched: ${v.unpatched}\n\n` +
      "DO NOT DEPLOY THIS BUNDLE — it 500s every route on the live edge.\n" +
      "Fix: remove any donor/symlinked node_modules, run a fresh `npm ci`, then\n" +
      "rebuild. Clearing .next/.open-next alone does NOT fix it.\n",
  );
  process.exitCode = 1;
}

// Run only when invoked directly, so tests can import the pure helpers.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
